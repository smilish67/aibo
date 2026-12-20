import { useEffect, useRef, useState } from 'react'
import { mountBoard } from '@aibo/canvas-bridge'
import { useReportMarkdown } from '@aibo/work-ui'
import { Id, type BoardCard, type ServerEvent } from '@aibo/protocol'
import { projectPath } from '@aibo/client'
import { FileText, ExternalLink, Sparkles } from 'lucide-react'
import { Sheet, useMobile, useData, Failed, safeLink, useEvent, message } from './common'

type Handle = Awaited<ReturnType<typeof mountBoard>>
type Focus = Extract<ServerEvent, { type: 'aibo:spotlight' }>
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

function DocumentText({ path }: { path: string }) {
  const doc = useData<{ plainText: string; archivedAt?: string }>(path, ['board:changed'])
  if (!doc.data) return <Failed {...doc} />
  if (doc.data.archivedAt) return <p role="alert">보관된 문서예요.</p>
  return <p className="details">{doc.data.plainText || '본문이 비어 있어요.'}</p>
}

function Reading({ card, heading }: { card: BoardCard; heading?: string }) {
  const source = str(card.payload.text) ?? str(card.payload.summary) ?? '본문이 비어 있어요.'
  const { open } = useMobile()
  const { content, ready } = useReportMarkdown(source)
  const body = useRef<HTMLElement>(null)
  const [missing, miss] = useState(false)
  const sources =
    card.personal && Array.isArray(card.payload.sources) ? card.payload.sources.slice(0, 24) : []
  useEffect(() => {
    if (!heading || !ready || !body.current) return
    const target = Array.from(body.current.querySelectorAll<HTMLElement>('[data-heading]')).find(
      (el) => el.dataset.heading === heading.trim().replace(/\s+/gu, ' ')
    )
    miss(!target)
    if (!target) return
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'start' })
  }, [ready, heading])
  return (
    <>
      {missing && <p role="status">이 제목을 현재 결과에서 찾지 못했어요.</p>}
      <article ref={body} className="mobile-report" aria-label="보고서 본문">
        {content}
      </article>
      {card.personal && (
        <footer aria-label="작성 근거" className="mobile-evidence">
          {card.payload.basis === 'model' && !sources.length ? '모델 답변 · 외부 검색 없음 · ' : ''}나만
          보기
          {sources.map((item, i) => {
            if (
              !item ||
              typeof item !== 'object' ||
              !Id.safeParse(item.id).success ||
              typeof item.title !== 'string'
            )
              return null
            return (
              <button
                className="line"
                key={i}
                onClick={() => open(item.kind === 'issue' ? 'issue' : 'board', item.id, card.projectId)}
              >
                원본 보기 · {item.title || '제목 없음'}
                <ExternalLink />
              </button>
            )
          })}
        </footer>
      )}
    </>
  )
}

export function Board({
  id,
  focus,
  preview
}: {
  id: string
  focus?: Focus
  preview?: { id: string; heading?: string }
}) {
  const { workspace, edit, open, client, notify } = useMobile()
  const root = projectPath(workspace.id, id)
  const board = useData<BoardCard[]>(root + '/board', [
    'board:changed',
    'anchor:updated',
    'aibo:insert_card',
    'issue:changed',
    'channel:changed',
    'channel:message'
  ])
  const host = useRef<HTMLDivElement>(null)
  const [handle, ready] = useState<Handle>()
  const [failed, fail] = useState(false)
  const [detail, show] = useState('')
  const card = board.data?.find((c) => c.id === detail)
  const p = card?.payload
  const link = safeLink(p?.url)
  const file = str(p?.attachmentId)
  const loaded = !!board.data
  const latest = useRef(board.data)
  latest.current = board.data
  useEffect(() => {
    if (!loaded || failed || !host.current) return
    let disposed = false,
      current: Handle | undefined
    void (async () => {
      try {
        current = await mountBoard(host.current!, {
          projectId: id,
          cards: latest.current!,
          mode: 'page',
          readOnly: true,
          emit: (event) => {
            try {
              client.send(event)
            } catch (e) {
              notify(message(e))
            }
          },
          onOpen: (c) => {
            const { refId, refType } = c.payload
            if (typeof refId === 'string' && (refType === 'issue' || refType === 'thread'))
              open(refType, refId, id)
            else show(c.id)
          }
        })
        if (disposed) current.destroy()
        else ready(current)
      } catch {
        if (!disposed) fail(true)
      }
    })()
    return () => {
      disposed = true
      current?.destroy()
      ready(undefined)
    }
  }, [id, loaded, failed])
  useEffect(() => {
    if (board.data) handle?.setCards(board.data)
  }, [board.data, handle])
  useEffect(() => {
    if (focus) show(preview?.id ?? '')
  }, [focus, preview])
  useEffect(() => {
    if (!preview && focus?.blockId) handle?.receive(focus)
  }, [handle, focus, preview])
  useEvent((e) => {
    if (e.type === 'aibo:insert_card' && e.projectId === id && (!e.areaId || e.areaId === 'main'))
      handle?.receive(e)
  })
  if (!board.data) return <Failed {...board} />
  if (failed) return <Failed error={true} refresh={() => fail(false)} />
  return (
    <>
      <div className="board-title row">
        <FileText />
        읽기 전용 · {board.data.length}개
      </div>
      <div className="board fill">
        <div ref={host} className="mount" />
      </div>
      {detail && !card && (
        <p role="alert" className="quiet">
          자료를 찾을 수 없거나 열람 권한이 없어요.
        </p>
      )}
      {!card && workspace.role !== 'guest' && (
        <button className="primary modify" onClick={() => edit('프로젝트 보드를 이렇게 수정해 줘. ')}>
          <Sparkles />
          아이보에게 수정 요청
        </button>
      )}
      {card && p && (
        <Sheet title={str(p.title) ?? '보드 자료'} close={() => show('')}>
          {p.documentId === card.id ? (
            <DocumentText path={root + '/documents/' + encodeURIComponent(card.id)} />
          ) : card.cardType === 'artifact' && p.artifactType === 'document' ? (
            <Reading
              key={card.id}
              card={card}
              heading={preview?.id === card.id ? preview.heading : undefined}
            />
          ) : (
            <p className="details">
              {str(p.text) ?? str(p.summary) ?? str(p.status) ?? '추가 내용이 없어요.'}
            </p>
          )}
          {link && (
            <a className="line" href={link} target="_blank" rel="noreferrer">
              링크 열기
              <ExternalLink />
            </a>
          )}
          {file && (
            <a className="line" href={root + '/files/' + encodeURIComponent(file)} download>
              파일 다운로드
              <ExternalLink />
            </a>
          )}
          {workspace.role !== 'guest' && (
            <button className="primary" onClick={() => edit('이 자료를 수정해 줘. ', [card.id])}>
              <Sparkles />
              아이보에게 수정 요청
            </button>
          )}
        </Sheet>
      )}
    </>
  )
}
