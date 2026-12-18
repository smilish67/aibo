import { useEffect, useMemo, useRef, useState } from 'react'
import { mountBoard } from '@aibo/canvas-bridge'
import { post } from '@aibo/client'
import type { AppManifest, BoardCard, CanvasToAiboEvent, SessionAnchor } from '@aibo/protocol'
import { Box, FileText, LayoutGrid, NotebookPen, Sparkles, Upload } from 'lucide-react'
import {
  Dialog,
  Entry,
  Status,
  string,
  titleOf,
  updated,
  useEvents,
  useHost,
  useResource,
  type Spotlight
} from './shared'

const watchdog: AppManifest = {
  id: 'api-cost-watchdog',
  name: 'API 비용 워치독',
  version: '1.0.0',
  schedule: '*/5 * * * *',
  entrypoint: './worker.ts',
  mcpTools: [
    { name: 'get_daily_spend', description: '오늘 공급자별 API 비용 조회' },
    { name: 'run_cost_check', description: '즉시 비용 이상 급증 점검 실행' }
  ],
  mobileSheet: {
    widgets: [
      { type: 'progress', key: 'spend_ratio', label: '오늘 누적 사용량' },
      { type: 'slider', key: 'daily_limit_usd', min: 20, max: 80, step: 5 },
      { type: 'action', tool: 'run_cost_check', label: '지금 즉시 비용 점검 실행' }
    ]
  }
}
type Props = {
  p: string
  path: string
  cards: BoardCard[]
  reload: () => void
  active: boolean
  open: (card: BoardCard) => void
  highlight: string | null
  onHighlight: (a: string | null) => void
  closeOwned: (id: string) => void
  spot?: Spotlight
  clear: () => void
  onAnchor: (a: SessionAnchor) => void
}
type Handle = Awaited<ReturnType<typeof mountBoard>>

export function Board(props: Props) {
  const { client, writable, notify, run, ask, insert, chooseRefs, focus } = useHost()
  const { cards, p, path, active, reload, highlight, spot } = props
  const root = useRef<HTMLDivElement>(null),
    file = useRef<HTMLInputElement>(null)
  const [handle, set] = useState<Handle>()
  const [page, toggle] = useState(false)
  const [attempt, retry] = useState(0)
  const [error, fail] = useState(false)
  const [drop, drag] = useState(false)
  const [busy, uploading] = useState(false)
  const [modal, show] = useState<'노트' | '세션 앵커' | '산출물'>()
  const hide = () => show(undefined)
  const hasDrive = cards.some((c) => c.cardType === 'live_ref' && c.payload.refType === 'drive')
  const drive = useResource<{ id: string; name: string; url: string; modifiedTime?: string }[]>(
    hasDrive ? '/api/google/drive' : undefined
  )
  useEffect(() => {
    if (!active || !hasDrive) return
    const update = () => {
      if (!document.hidden) drive.reload()
    }
    update()
    window.addEventListener('focus', update)
    const timer = setInterval(update, 60000)
    return () => {
      window.removeEventListener('focus', update)
      clearInterval(timer)
    }
  }, [hasDrive, active, drive.reload])
  // Refresh only the rendered reference. Never write a user's Drive metadata back on a move.
  const rendered = useMemo(
    () =>
      cards.map((c) => {
        if (c.cardType !== 'live_ref' || c.payload.refType !== 'drive') return c
        const file = drive.data?.find((f) => f.id === c.payload.refId)
        const status = drive.error
          ? '연결 확인'
          : file?.modifiedTime
            ? new Date(file.modifiedTime).toLocaleDateString('ko-KR')
            : 'Drive'
        return {
          ...c,
          payload: { ...c.payload, status, ...(file ? { title: file.name, url: file.url } : {}) }
        }
      }),
    [cards, drive.data, drive.error]
  )
  function emit(event: CanvasToAiboEvent) {
    if (event.projectId !== p) return
    if (event.type === 'canvas:selection_changed') {
      chooseRefs(
        p,
        event.blockIds.map((id, i) => {
          const c = cards.find((v) => v.id === id)
          return { id, title: c ? titleOf(c) : event.summaries[i] }
        })
      )
      if (client.state === 'online')
        try {
          client.send(event)
        } catch {
          notify('선택한 자료는 이 창에서만 참조합니다.')
        }
    } else if (event.type === 'canvas:ask_amadeus') {
      void ask(p, event.prompt || '선택한 자료를 함께 검토하고 핵심 내용을 정리해 줘.', event.blockIds)
    } else {
      if (client.state !== 'online') return notify('연결을 복구한 후 승격하세요.')
      try {
        client.send(event)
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
        for (const c of changed) {
          const before = cards.find((v) => v.id === c.id)!
          await client.request(
            path + '/board/' + c.id,
            updated('PUT', { ...before, x: c.x, y: c.y, revision: c.revision })
          )
        }
      } finally {
        reload()
      }
    })
  }
  const live = useRef({ props, emit, moved })
  live.current = { props, emit, moved }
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
      cards: live.current.props.cards,
      mode: page ? 'page' : 'edgeless',
      readOnly: !writable,
      emit: (e) => live.current.emit(e),
      onChange: (list) => live.current.moved(list),
      onOpen: (c) => live.current.props.open(c),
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
    if (e.type === 'aibo:insert_card' && e.projectId === p) handle?.receive(e)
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
          {page ? '문서' : '캔버스'}
        </button>
        <small>{cards.length}개</small>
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
            <button onClick={() => show('노트')}>
              <NotebookPen />
              노트
            </button>
            <button onClick={() => show('산출물')}>
              <Box />
              산출물
            </button>
            <button className="d-primary" onClick={() => show('세션 앵커')}>
              <Sparkles />새 세션
            </button>
          </>
        ) : (
          <small>읽기 전용</small>
        )}
      </div>
      {error && <Status error={true} reload={() => retry((n) => n + 1)} />}
      <div className="d-flex" ref={root} />
      {drop && <div className="d-drop">보드에 파일 놓기</div>}
      {active && modal && (
        <Dialog title={modal + ' 만들기'} close={hide}>
          {modal === '산출물' ? (
            <Entry
              label="보드에 산출물 만들기"
              submit={async () => {
                const c = await insert(p, 'artifact', {
                  title: watchdog.name,
                  summary: '5분마다 API 비용을 확인하고 한도와 비교합니다.',
                  manifest: watchdog
                })
                reload()
                hide()
                focus(p, c.id)
              }}
            >
              <h3>{watchdog.name}</h3>
              <p>전역 앱으로 승격하면 5분마다 비용을 점검합니다.</p>
              <details>
                <summary>매니페스트 보기</summary>
                <pre>{JSON.stringify(watchdog, null, 2)}</pre>
              </details>
            </Entry>
          ) : (
            <Entry
              label="만들기"
              submit={async (data) => {
                const title = String(data.get('title')).trim(),
                  text = String(data.get('text')).trim()
                if (modal === '노트') {
                  await insert(p, 'material', { title, text, summary: text.slice(0, 360) })
                  reload()
                } else {
                  const a = await client.request<SessionAnchor>(
                    path + '/anchors',
                    post({ title, goalPrompt: text, colorAccent: string(data.get('color')) })
                  )
                  props.onAnchor(a)
                }
                hide()
              }}
            >
              <label>
                제목
                <input name="title" required maxLength={200} />
              </label>
              <label>
                {modal === '노트' ? '내용' : '작업 목표'}
                <textarea name="text" required rows={5} maxLength={32768} />
              </label>
              {modal === '세션 앵커' && (
                <label>
                  세션 색상
                  <input name="color" type="color" defaultValue="#818cf8" />
                </label>
              )}
            </Entry>
          )}
        </Dialog>
      )}
    </section>
  )
}
