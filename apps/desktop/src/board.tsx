import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { mountBoard, windowKind, type CardLink, type WindowKind } from '@aibo/canvas-bridge'
import { doing, post } from '@aibo/client'
import type { BoardCard, CanvasToAiboEvent } from '@aibo/protocol'
import { LayoutGrid, List, Maximize, Minus, NotebookPen, Paperclip, Plus } from 'lucide-react'
import './board.css'
import {
  Status,
  localReview,
  string,
  titleOf,
  updated,
  useEvents,
  useHost,
  webUrl,
  type Spotlight
} from './shared'
import { matchesManifest, useCatalog } from './artifact'
import { Documents, flushDocuments } from './documents/workspace'
import { scopePath } from './areas'
import { carried, dropped, sizes, type Carried, type Place } from './carry'
import { useSessions } from './sessions'
import { useEntered, Windows } from './windows'
import type { DocumentTarget } from './links'
import { isView, LargeView, useViews, viewAddress } from './views'

export type BoardCommand = { type: 'document' | 'file' | 'memo' }
type Props = {
  /** Something chosen from the new-tab menu. Each choice is a new object. */
  command?: BoardCommand
  openPage?: (url: string) => void
  /** Show a part of the app on the canvas. */
  takeOut?: (what: Carried, at?: Place) => void
  p: string
  areaId: string
  path: string
  cards: BoardCard[]
  reload: () => void
  active: boolean
  homeActivation?: number
  open: (card: BoardCard) => void
  highlight: string | null
  onHighlight: (a: string | null) => void
  closeOwned: (id: string) => void
  spot?: Spotlight
  clear: () => void
}
type Handle = Awaited<ReturnType<typeof mountBoard>>
/** How far below the top edge of a window the pointer holds it. */
const grab = 16
/** A picture lies on the board in its own shape. */
async function shapeOf(file: File) {
  if (!/^image\//.test(file.type)) return
  const picture = await createImageBitmap(file).catch(() => undefined)
  if (!picture) return
  const { width, height } = picture
  picture.close()
  const scale = Math.min(1, 460 / width, 460 / height)
  return {
    width: Math.max(210, Math.round(width * scale)),
    height: Math.max(96, Math.round(height * scale))
  }
}
const isDrive = (c: BoardCard) => c.cardType === 'live_ref' && c.payload.refType === 'drive'

export function Board({
  documentTarget,
  documentTitle,
  ...props
}: Props & { documentTarget?: DocumentTarget; documentTitle: (title?: string) => void }) {
  return (
    <Documents
      path={props.path}
      areaId={props.areaId}
      p={props.p}
      active={props.active}
      homeActivation={props.homeActivation}
      target={documentTarget}
      title={documentTitle}
      reload={props.reload}
      spot={props.spot}
      cards={props.cards}
      command={props.command}
    >
      {(tools, showing) => <Canvas {...props} active={props.active && showing} tools={tools} />}
    </Documents>
  )
}
function Canvas(props: Props & { tools: ReactNode }) {
  const { client, writable, notify, run, ask, insert, chooseRefs, forgetRefs, user, open, workspace } =
    useHost()
  const { p, areaId, path, active, reload, highlight, spot } = props
  const [removed, hide] = useState(() => new Map<string, number>())
  const cards = useMemo(
    () =>
      removed.size
        ? props.cards.filter((c) => !removed.has(c.id) || (c.revision ?? 0) > removed.get(c.id)!)
        : props.cards,
    [props.cards, removed]
  )
  useEffect(() => {
    hide((prev) => {
      if (!prev.size) return prev
      const next = new Map(prev)
      for (const [id, revision] of prev)
        if (!props.cards.some((c) => c.id === id && (c.revision ?? 0) <= revision)) next.delete(id)
      return next.size === prev.size ? prev : next
    })
  }, [props.cards])
  type Version = { id: string; revision: number }
  const moving = useRef(new Map<string, Promise<BoardCard>>())
  function remove(list: BoardCard[]) {
    if (!writable || !list.length || list.some((c) => c.revision == null || removed.has(c.id))) return
    const url = scopePath(path + '/board/trash', areaId)
    hide((prev) => new Map([...prev, ...list.map((c) => [c.id, c.revision!] as const)]))
    const reveal = () =>
      hide((prev) => {
        const next = new Map(prev)
        for (const c of list) next.delete(c.id)
        return next
      })
    run(async () => {
      try {
        if (!(await flushDocuments(user.id, p, list))) {
          reveal()
          notify('저장하지 못한 문서가 있어 삭제하지 않았어요.')
          return
        }
        const items = await Promise.all(
          list.map(async (c) => {
            const moved = await moving.current.get(c.id)
            return { id: c.id, revision: moved?.revision ?? c.revision! }
          })
        )
        const undo = await client.request<Version[]>(url, post({ items }))
        const label =
          list.length === 1
            ? list[0].payload.documentId
              ? '문서를 휴지통으로 옮겼어요.'
              : list[0].cardType === 'anchor'
                ? '홈에서만 삭제했어요. 세션은 유지돼요.'
                : windowKind(list[0])
                  ? '캔버스에서 치웠어요.'
                  : list[0].cardType === 'live_ref'
                    ? '홈에서 링크만 삭제했어요.'
                    : '홈에서 삭제했어요.'
            : '홈에서 ' + list.length + '개를 삭제했어요.'
        notify(label, () =>
          run(async () => {
            try {
              await client.request(url, post({ items: undo, restore: true }))
              reveal()
            } finally {
              reload()
            }
          }, '복원했어요.')
        )
      } catch (e) {
        reveal()
        throw e
      } finally {
        reload()
      }
    })
  }
  const root = useRef<HTMLDivElement>(null),
    file = useRef<HTMLInputElement>(null)
  const [handle, set] = useState<Handle>()
  const [page, toggle] = useState(false)
  const [attempt, retry] = useState(0)
  const [error, fail] = useState(false)
  const [drop, drag] = useState(false)
  // The outline of a window that is being brought here.
  const [ghost, shadow] = useState<WindowKind>()
  useEffect(() => {
    if (!ghost) return
    const over = () => shadow(undefined)
    window.addEventListener('dragend', over)
    return () => window.removeEventListener('dragend', over)
  }, [ghost])
  const [busy, uploading] = useState(false)
  // Where the memo being written will lie, or anywhere there is room.
  const [memo, setMemo] = useState<boolean | (Place & { left: number; top: number })>(false)
  const pointer = useRef<{ x: number; y: number }>(undefined)
  const [draft, changeDraft] = useState('')
  const [writing, write] = useState(false)
  const hasTools = cards.some((c) => c.cardType === 'artifact' && c.payload.manifest)
  const catalog = useCatalog(writable && hasTools, p)
  const hasDrive = !localReview && cards.some(isDrive)
  const previousActive = useRef(active)
  useEffect(() => {
    const resumed = active && !previousActive.current
    previousActive.current = active
    if (!active || !hasDrive) return
    const update = () => {
      if (!document.hidden) reload()
    }
    if (resumed) update()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    const timer = setInterval(update, 60000)
    return () => {
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
      clearInterval(timer)
    }
  }, [hasDrive, active, reload])

  // For our own pins only, the personal recent list can still supply a title
  // when the board lookup is unavailable. Never reuse it across board reads.
  const [recent, setRecent] = useState<WeakMap<BoardCard, string>>()
  useEffect(() => {
    const unresolved = cards.filter((c) => isDrive(c) && c.payload.refId && !c.payload.url)
    if (localReview || !active || !unresolved.length) return
    const controller = new AbortController()
    client
      .request<{ id: string; name: string }[]>('/api/google/drive', { signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return
        const names = new WeakMap<BoardCard, string>()
        for (const card of unresolved) {
          const file = items.find((f) => f.id === card.payload.refId)
          if (file) names.set(card, file.name)
        }
        setRecent(names)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [client, cards, active])
  const sessions = useSessions().list
  const rendered = useMemo(
    () =>
      cards.map((c) => {
        if (windowKind(c) === 'session') {
          const s = sessions.find((s) => s.id === c.payload.refId)
          if (!s) return c
          const title = s.agent === 'shell' && !s.named ? c.payload.title : s.title
          const status = s.alive || s.state === 'done' ? doing(s) : undefined
          return { ...c, payload: { ...c.payload, title, status } }
        }
        const { attachmentId, mimeType, summary } = c.payload
        if (attachmentId && /^image\//.test(string(mimeType) || string(summary)))
          return { ...c, payload: { ...c.payload, image: path + '/files/' + attachmentId } }
        // Keep unregistered manifests available in the file preview only.
        if (
          c.cardType === 'artifact' &&
          c.payload.manifest &&
          !catalog.data?.some((tool) => matchesManifest(tool, c.payload.manifest))
        ) {
          return { ...c, payload: { ...c.payload, manifest: undefined } }
        }
        const title = recent?.get(c)
        if (title) return { ...c, payload: { ...c.payload, title } }
        if (isView(c)) return { ...c, payload: { ...c.payload, frame: viewAddress(path, c) } }
        type Pages = { image?: string }[] | undefined
        const sources = c.payload.sources as Pages
        const map = c.payload.map as { branches: { sources: Pages }[] } | undefined
        if (!map && !sources?.some((page) => page.image)) return c
        const shown = (pages: Pages) =>
          pages?.map((s) =>
            s.image ? { ...s, image: '/api/workspaces/' + workspace.id + '/previews/' + s.image } : s
          )
        return {
          ...c,
          payload: {
            ...c.payload,
            sources: shown(sources),
            ...(map && {
              map: { ...map, branches: map.branches.map((b) => ({ ...b, sources: shown(b.sources) })) }
            })
          }
        }
      }),
    [cards, recent, catalog.data, workspace.id, path, sessions]
  )
  function emit(event: CanvasToAiboEvent) {
    if (event.projectId !== p) return
    if (event.type === 'canvas:selection_changed') {
      const summaries = [...event.summaries]
      const refs = event.blockIds.map((id, i) => {
        const card = cards.find((v) => v.id === id)
        if (card && !isDrive(card)) return { id, title: titleOf(card) }
        summaries[i] = card ? 'Google Drive 문서' : '보드 카드'
        return { id, title: summaries[i] }
      })
      chooseRefs(p, refs)
      if (client.state === 'online')
        try {
          client.send({ ...event, summaries, areaId })
        } catch {
          notify('선택한 자료는 이 창에서만 참조해요.')
        }
    } else if (event.type === 'canvas:ask_amadeus') {
      // This button submits a turn directly. Its retry keeps these ids on
      // the original message, never on the next unrelated question.
      forgetRefs(p, areaId, new Set(event.blockIds))
      void ask(p, event.prompt || '선택한 자료를 함께 검토하고 핵심 내용을 정리해 줘.', event.blockIds)
    } else {
      if (client.state !== 'online') return notify('연결을 복구한 후 승격하세요.')
      try {
        // The project default is implicit in the three-hook bridge.
        client.send(areaId === 'main' ? event : { ...event, areaId })
        notify('전역 앱 승격을 요청했어요.')
      } catch {
        notify('연결을 복구한 후 승격하세요.')
      }
    }
  }
  function moved(next: BoardCard[]) {
    const changed = next.filter((c) => {
      const before = cards.find((v) => v.id === c.id)
      return (
        before &&
        (before.x !== c.x || before.y !== c.y || before.width !== c.width || before.height !== c.height)
      )
    })
    run(async () => {
      try {
        await Promise.all(
          changed.map(async (c) => {
            const before = cards.find((v) => v.id === c.id)!
            const write = async (previous?: BoardCard) =>
              client.request<BoardCard>(
                scopePath(path + '/board/' + c.id, areaId),
                updated('PUT', {
                  ...before,
                  payload: isDrive(before) ? { refType: 'drive' } : before.payload,
                  x: c.x,
                  y: c.y,
                  width: c.width,
                  height: c.height,
                  revision: previous?.revision ?? c.revision
                })
              )
            const prev = moving.current.get(c.id)
            const next = prev ? prev.then(write) : write()
            moving.current.set(c.id, next)
            try {
              await next
            } finally {
              if (moving.current.get(c.id) === next) moving.current.delete(c.id)
            }
          })
        )
      } finally {
        reload()
      }
    })
  }
  const follow = (link: CardLink) => {
    if (link.kind === 'page') props.openPage?.(link.url)
    else window.dispatchEvent(new CustomEvent('aibo:say', { detail: link.text }))
  }
  const [scale, rescale] = useState(1)
  const [enlarged, enlarge] = useState<string>()
  const large = useRef<HTMLIFrameElement>(null)
  const whole = cards.find((c) => c.id === enlarged && isView(c))
  useViews({ path, cards, handle, large, opened: whole?.id, openPage: props.openPage })
  const inside = useEntered(handle, active && !page)
  function blank(at: Place) {
    const box = root.current!.getBoundingClientRect()
    const { x, y } = pointer.current ?? { x: box.left + 40, y: box.top + 40 }
    if (writable) setMemo({ ...at, left: x - box.left, top: y - box.top })
  }
  const live = useRef({ props, emit, moved, rendered, remove, follow, inside, blank })
  live.current = { props, emit, moved, rendered, remove, follow, inside, blank }
  useEffect(() => {
    let disposed = false,
      board: Handle | undefined
    fail(false)
    set(undefined)
    const el = document.createElement('div')
    el.style.height = '100%'
    root.current!.append(el)
    void mountBoard(el, {
      projectId: p,
      cards: live.current.rendered,
      mode: page ? 'page' : 'edgeless',
      readOnly: !writable,
      emit: (e) => live.current.emit(e),
      onRemove: (list) => live.current.remove(list),
      onChange: (list) => live.current.moved(list),
      onOpen: (c) => {
        if (isDrive(c) && !c.payload.url)
          return notify(
            localReview
              ? '이 PC에서는 Google Drive 문서를 불러올 수 없어요.'
              : '받은 편지함에서 Google 계정을 다시 연결하거나 문서 접근 권한을 확인하세요.'
          )
        if (isView(c)) enlarge(c.id)
        else live.current.props.open(c)
      },
      onGuide: (detail) => window.dispatchEvent(new CustomEvent('aibo:look', { detail })),
      onLink: (link) => live.current.follow(link),
      onEnter: (c) => void live.current.inside.enter(c),
      onMove: () => live.current.inside.moved(),
      onBlank: (at) => live.current.blank(at),
      onZoom: rescale,
      onHighlight: (id) => live.current.props.onHighlight(id),
      onCloseTabs: (id) => live.current.props.closeOwned(id)
    }).then(
      (result) => {
        if (disposed) return result.destroy()
        board = result
        set(result)
      },
      () => {
        if (!disposed) fail(true)
      }
    )
    return () => {
      disposed = true
      board?.destroy()
      el.remove()
    }
  }, [p, writable, page, attempt])
  useEffect(() => handle?.setCards(rendered), [handle, rendered])
  const done = useRef<BoardCommand | undefined>(undefined)
  const { command } = props
  useEffect(() => {
    if (!command || command === done.current || !active) return
    done.current = command
    if (command.type === 'file') file.current?.click()
    if (command.type === 'memo') setMemo(true)
  }, [command, active])
  useEffect(() => handle?.highlightAnchor(highlight), [handle, highlight])
  useEvents((e) => {
    // Desk reloads all inserted cards. Show artifacts only after the catalog check above.
    if (
      e.type === 'aibo:insert_card' &&
      e.projectId === p &&
      (!e.areaId || e.areaId === areaId) &&
      e.cardType !== 'artifact'
    )
      handle?.receive(e)
  })
  useEffect(() => {
    if (!active || !handle || spot?.type !== 'aibo:spotlight') return
    if (spot.blockId && !cards.some((c) => c.id === spot.blockId)) {
      const t = setTimeout(() => {
        props.clear()
        notify('보드에서 해당 카드를 찾지 못했어요.')
      }, 4000)
      return () => clearTimeout(t)
    }
    const frame = requestAnimationFrame(() => {
      handle.receive(spot)
      props.clear()
    })
    return () => cancelAnimationFrame(frame)
  }, [active, handle, spot, cards])
  /** Where the pointer is, if it is over the canvas. */
  const here = (): Place | undefined => pointer.current && handle?.at(pointer.current)
  async function memorize(text: string, at?: Place) {
    const [heading, ...body] = text.trim().split('\n')
    const rest = body.join('\n').trim() || heading
    const title = heading.replace(/^#+\s*/, '').slice(0, 200) || '메모'
    await insert(p, 'material', { title, text: rest, summary: rest.slice(0, 360) }, at)
    reload()
  }
  const pasted = useRef((_: ClipboardEvent) => {})
  pasted.current = (e) => {
    const from = e.target
    if (
      !e.clipboardData ||
      page ||
      !writable ||
      document.querySelector('dialog[open]') ||
      (from instanceof Element && from.closest('input, textarea, [contenteditable=true], .cw'))
    )
      return
    const files = Array.from(e.clipboardData.files)
    const text = e.clipboardData.getData('text/plain').trim()
    if (!files.length && !text) return
    e.preventDefault()
    if (files.length) return upload(files, here())
    const url = /^https?:\/\/\S+$/i.test(text) ? webUrl(text) : undefined
    const host = url && new URL(url).hostname
    run(async () => {
      if (!url) return memorize(text.slice(0, 32768), here())
      await insert(p, 'material', { url, title: host!, summary: host! }, here())
      reload()
    })
  }
  useEffect(() => {
    if (!active) return
    const paste = (e: ClipboardEvent) => pasted.current(e)
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [active])
  function upload(files: File[], at?: Place) {
    if (!writable || busy || page || !files.length) return
    uploading(true)
    run(async () => {
      try {
        for (const [i, f] of files.entries()) {
          const form = new FormData()
          form.set('file', f)
          const a = await client.request<{
            id: string
            filename: string
            mimeType: string
            sizeBytes: number
          }>(path + '/files', { method: 'POST', body: form })
          await insert(
            p,
            'material',
            {
              title: a.filename,
              attachmentId: a.id,
              mimeType: a.mimeType,
              summary: a.mimeType + ' · ' + Math.ceil(a.sizeBytes / 1024) + ' KB'
            },
            { ...(at && { x: at.x + i * 28, y: at.y + i * 28 }), ...(await shapeOf(f)) }
          )
        }
      } finally {
        uploading(false)
        reload()
      }
    }, '파일을 보드에 추가했어요.')
  }
  return (
    <section
      className="d-board"
      data-list={page || undefined}
      onPointerMove={(e) => {
        pointer.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerLeave={() => {
        pointer.current = undefined
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          drag(writable && !page)
        }
        const kind = !page && props.takeOut && carried(e, p)
        if (!kind) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        shadow(kind)
        const box = e.currentTarget.getBoundingClientRect()
        const x = e.clientX - box.left - (sizes[kind].width / 2) * scale
        e.currentTarget.style.setProperty('--carried', `${x}px ${e.clientY - box.top - grab * scale}px`)
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
        drag(false)
        shadow(undefined)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        shadow(undefined)
        const what = dropped(e, p)
        const at = handle && !page ? handle.at({ x: e.clientX, y: e.clientY }) : undefined
        if (!what) return upload(Array.from(e.dataTransfer.files), at)
        const size = sizes[what.window]
        props.takeOut?.(what, at && { x: at.x - size.width / 2, y: at.y - grab, ...size })
      }}
    >
      <input
        type="file"
        multiple
        hidden
        ref={file}
        onChange={(e) => {
          upload(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      {error && <Status error={true} reload={() => retry((n) => n + 1)} />}
      {!!catalog.error && hasTools && (
        <div className="d-row d-warning">
          도구의 실행 권한을 확인하지 못했어요. <button onClick={catalog.reload}>다시 시도</button>
        </div>
      )}
      {memo && active && writable && !page && (
        <form
          className="d-quick-memo"
          style={
            typeof memo === 'object'
              ? {
                  left: `min(${memo.left}px, 100% - 376px)`,
                  top: `min(${memo.top}px, 100% - 230px)`,
                  bottom: 'auto',
                  translate: 'none'
                }
              : undefined
          }
          onSubmit={(e) => {
            e.preventDefault()
            if (!draft.trim() || writing) return
            write(true)
            run(async () => {
              try {
                await memorize(draft, typeof memo === 'object' ? { x: memo.x, y: memo.y } : undefined)
                changeDraft('')
                setMemo(false)
              } finally {
                write(false)
              }
            })
          }}
        >
          <textarea
            aria-label="메모 내용"
            autoFocus
            maxLength={32768}
            rows={3}
            placeholder="메모"
            value={draft}
            onChange={(e) => changeDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') {
                e.preventDefault()
                setMemo(false)
              }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <div className="d-row">
            <button className="d-end" type="button" onClick={() => setMemo(false)}>
              닫기
            </button>
            <button type="submit" disabled={writing || !draft.trim()} className="d-primary">
              추가
            </button>
          </div>
        </form>
      )}
      <div className="d-flex" ref={root} />
      {handle && !props.cards.length && !memo && !drop && (
        <div className="b-empty">
          <LayoutGrid />
          <span>아이보에게 말을 걸면 하는 일이 여기에 펼쳐져요</span>
        </div>
      )}
      <div className="b-tools" role="toolbar" aria-label="보드 도구">
        {props.tools}
        {writable && !page && (
          <>
            <button
              title="파일 업로드"
              aria-label="파일 업로드"
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              <Paperclip />
            </button>
            <button title="메모" aria-label="메모" onClick={() => setMemo(!memo)} aria-pressed={!!memo}>
              <NotebookPen />
            </button>
          </>
        )}
        <hr />
        <button
          title="보드 보기 전환"
          aria-label={page ? '카드 보기' : '목록 보기'}
          onClick={() => toggle(!page)}
        >
          {page ? <LayoutGrid /> : <List />}
        </button>
        {!page && (
          <>
            <button title="작게" aria-label="작게" onClick={() => handle?.zoom('out')}>
              <Minus />
            </button>
            <button
              className="b-scale"
              title="원래 크기"
              aria-label="원래 크기"
              onClick={() => handle?.zoom('reset')}
            >
              {Math.round(scale * 100)}%
            </button>
            <button title="크게" aria-label="크게" onClick={() => handle?.zoom('in')}>
              <Plus />
            </button>
            <button title="모두 보기" aria-label="모두 보기" onClick={() => handle?.zoom('fit')}>
              <Maximize />
            </button>
          </>
        )}
      </div>
      {whole && (
        <LargeView
          card={whole}
          path={path}
          frame={large}
          close={() => {
            // The small one shows what was done in the large one.
            handle?.refresh(whole.id)
            enlarge(undefined)
          }}
        />
      )}
      {drop && <div className="d-drop">보드에 파일 놓기</div>}
      {ghost && (
        <div className="cw-carry">
          <i
            style={
              {
                width: sizes[ghost].width * scale,
                height: sizes[ghost].height * scale
              } as CSSProperties
            }
          />
        </div>
      )}
      {handle && !page && (
        <Windows
          cards={rendered}
          handle={handle}
          entered={inside.entered}
          leave={inside.leave}
          p={p}
          path={path}
          scale={scale}
          active={active}
          openPage={(url) => props.openPage?.(url)}
        />
      )}
    </section>
  )
}
