import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { mountBoard } from '@aibo/canvas-bridge'
import { post } from '@aibo/client'
import type { BoardCard, CanvasToAiboEvent } from '@aibo/protocol'
import { FileText, LayoutGrid, NotebookPen, Upload } from 'lucide-react'
import { Status, titleOf, updated, useEvents, useHost, type Spotlight } from './shared'
import { matchesManifest, useCatalog } from './artifact'
import { Documents, flushDocuments } from './documents/workspace'
import { scopePath } from './areas'
import type { DocumentTarget } from './links'

type Props = {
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
    >
      {(tools, showing) => <Canvas {...props} active={props.active && showing} tools={tools} />}
    </Documents>
  )
}
function Canvas(props: Props & { tools: ReactNode }) {
  const { client, writable, notify, run, ask, insert, chooseRefs, forgetRefs, user } = useHost()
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
          notify('저장하지 못한 문서가 있어 삭제하지 않았습니다.')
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
              ? '문서를 휴지통으로 옮겼습니다.'
              : list[0].cardType === 'anchor'
                ? '홈에서만 삭제했습니다. 세션은 유지됩니다.'
                : list[0].cardType === 'live_ref'
                  ? '홈에서 링크만 삭제했습니다.'
                  : '홈에서 삭제했습니다.'
            : '홈에서 ' + list.length + '개를 삭제했습니다.'
        notify(label, () =>
          run(async () => {
            try {
              await client.request(url, post({ items: undo, restore: true }))
              reveal()
            } finally {
              reload()
            }
          }, '복원했습니다.')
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
  const [busy, uploading] = useState(false)
  const [memo, setMemo] = useState(false)
  const [draft, changeDraft] = useState('')
  const [writing, write] = useState(false)
  const hasTools = cards.some((c) => c.cardType === 'artifact' && c.payload.manifest)
  const catalog = useCatalog(writable && hasTools, p)
  const hasDrive = cards.some(isDrive)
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
    if (!active || !unresolved.length) return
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
  const rendered = useMemo(
    () =>
      cards.map((c) => {
        // Keep unregistered manifests available in the file preview only.
        if (
          c.cardType === 'artifact' &&
          c.payload.manifest &&
          !catalog.data?.some((tool) => matchesManifest(tool, c.payload.manifest))
        ) {
          return { ...c, payload: { ...c.payload, manifest: undefined } }
        }
        const title = recent?.get(c)
        return title ? { ...c, payload: { ...c.payload, title } } : c
      }),
    [cards, recent, catalog.data]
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
          notify('선택한 자료는 이 창에서만 참조합니다.')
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
        notify('전역 앱 승격을 요청했습니다.')
      } catch {
        notify('연결을 복구한 후 승격하세요.')
      }
    }
  }
  function moved(next: BoardCard[]) {
    const changed = next.filter((c) => {
      const before = cards.find((v) => v.id === c.id)
      return before && (before.x !== c.x || before.y !== c.y)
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
  const live = useRef({ props, emit, moved, rendered, remove })
  live.current = { props, emit, moved, rendered, remove }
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
          return notify('받은 편지함에서 Google 계정을 다시 연결하거나 문서 접근 권한을 확인하세요.')
        live.current.props.open(c)
      },
      onGuide: (detail) => window.dispatchEvent(new CustomEvent('aibo:look', { detail })),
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
        notify('보드에서 해당 카드를 찾지 못했습니다.')
      }, 4000)
      return () => clearTimeout(t)
    }
    const frame = requestAnimationFrame(() => {
      handle.receive(spot)
      props.clear()
    })
    return () => cancelAnimationFrame(frame)
  }, [active, handle, spot, cards])
  function upload(files: File[]) {
    if (!writable || busy || page || !files.length) return
    uploading(true)
    run(async () => {
      try {
        for (const f of files) {
          const form = new FormData()
          form.set('file', f)
          const a = await client.request<{
            id: string
            filename: string
            mimeType: string
            sizeBytes: number
          }>(path + '/files', { method: 'POST', body: form })
          await insert(p, 'material', {
            title: a.filename,
            attachmentId: a.id,
            summary: a.mimeType + ' · ' + Math.ceil(a.sizeBytes / 1024) + ' KB'
          })
        }
      } finally {
        uploading(false)
        reload()
      }
    }, '파일을 보드에 추가했습니다.')
  }
  return (
    <section
      className="d-board"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          drag(writable && !page)
        }
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) drag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        upload(Array.from(e.dataTransfer.files))
      }}
    >
      <div className="d-row d-toolbar">
        <button onClick={() => toggle(!page)} title="보드 보기 전환">
          {page ? <FileText /> : <LayoutGrid />}
          {page ? '자료 목록' : '캔버스'}
        </button>
        <small>{cards.length}개</small>
        {props.tools}
        <span className="d-end" />
        {writable && !page ? (
          <>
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
            <button title="파일 업로드" disabled={busy} onClick={() => file.current?.click()}>
              <Upload />
              {busy ? '업로드 중' : '파일'}
            </button>
            <button onClick={() => setMemo(!memo)} aria-pressed={memo}>
              <NotebookPen />
              메모
            </button>
          </>
        ) : (
          <small>읽기 전용</small>
        )}
      </div>
      {error && <Status error={true} reload={() => retry((n) => n + 1)} />}
      {!!catalog.error && hasTools && (
        <div className="d-row d-warning">
          도구의 실행 권한을 확인하지 못했습니다. <button onClick={catalog.reload}>다시 시도</button>
        </div>
      )}
      {memo && active && writable && !page && (
        <form
          className="d-quick-memo"
          onSubmit={(e) => {
            e.preventDefault()
            if (!draft.trim() || writing) return
            write(true)
            run(async () => {
              try {
                const [heading, ...body] = draft.trim().split('\n')
                const text = body.join('\n').trim() || heading
                await insert(p, 'material', {
                  title: heading.slice(0, 200),
                  text,
                  summary: text.slice(0, 360)
                })
                reload()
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
            placeholder="메모를 입력하세요. 첫 줄이 제목이 됩니다."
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
              접기
            </button>
            <button type="submit" disabled={writing || !draft.trim()} className="d-primary">
              메모 추가
            </button>
          </div>
        </form>
      )}
      <div className="d-flex" ref={root} />
      {drop && <div className="d-drop">보드에 파일 놓기</div>}
    </section>
  )
}
