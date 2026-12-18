import { useEffect, useRef, useState } from 'react'
import { mountBoard } from '@aibo/canvas-bridge'
import type { BoardCard, ServerEvent } from '@aibo/protocol'
import { projectPath } from '@aibo/client'
import { FileText, ExternalLink, Sparkles } from 'lucide-react'
import { Sheet, useMobile, useData, Failed, safeLink, useEvent, message } from './common'

type Handle = Awaited<ReturnType<typeof mountBoard>>
type Focus = Extract<ServerEvent, { type: 'aibo:spotlight' }>
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

export function Board({ id, focus }: { id: string; focus?: Focus }) {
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
    if (focus) {
      show('')
      handle?.receive(focus)
    }
  }, [handle, focus])
  useEvent((e) => {
    if (e.type === 'aibo:insert_card' && e.projectId === id) handle?.receive(e)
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
      {workspace.role !== 'guest' && (
        <button className="primary modify" onClick={() => edit('프로젝트 보드를 이렇게 수정해 줘. ')}>
          <Sparkles />
          아이보에게 수정 요청
        </button>
      )}
      {card && p && (
        <Sheet title={str(p.title) ?? '보드 자료'} close={() => show('')}>
          <p className="details">
            {str(p.text) ?? str(p.summary) ?? str(p.status) ?? '추가 내용이 없어요.'}
          </p>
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
