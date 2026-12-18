/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted grouping, catch-up, avatar stacking and delivery feedback to Aibo ISO timestamps, transport, Korean labels and Lucide.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/message-grouping.ts
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/JumpToLatestButton.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ReplySummary.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/DeliveryNotice.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/delivery.ts
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { ArrowDown, Pencil, Sparkles, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Row } from '../feed.ts'
import { person, type Person } from '../shared.tsx'

export const calendarDay = (at: string) => new Date(at).toDateString()
export const clock = (at: string) =>
  new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
export function dateLabel(at: string) {
  const date = new Date(at)
  const now = new Date()
  if (calendarDay(at) === now.toDateString()) return '오늘'
  now.setDate(now.getDate() - 1)
  if (calendarDay(at) === now.toDateString()) return '어제'
  return date.toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short'
  })
}

export function continuesMessageGroup(previous: Row | undefined, current: Row) {
  return (
    !!previous &&
    !current.sharedToChannel &&
    !previous.sharedToChannel &&
    !current.isPinned &&
    !previous.pending &&
    !current.pending &&
    previous.channelId === current.channelId &&
    previous.authorId === current.authorId &&
    current.createdAt >= previous.createdAt &&
    Date.parse(current.createdAt) - Date.parse(previous.createdAt) <= 5 * 60 * 1000 &&
    calendarDay(previous.createdAt) === calendarDay(current.createdAt)
  )
}

export function JumpToLatestButton({
  visible,
  newMessageCount,
  onClick
}: {
  visible: boolean
  newMessageCount: number
  onClick(): void
}) {
  const label = newMessageCount > 0 ? '새 메시지 ' + newMessageCount + '개' : '최신 메시지로'
  return (
    <div className="bz-jump" inert={!visible} aria-hidden={!visible} data-visible={visible}>
      <div className="bz-jump-surface">
        <button data-jump-to-latest="" onClick={onClick}>
          <ArrowDown aria-hidden />
          {label}
        </button>
      </div>
    </div>
  )
}
export const nameOf = (people: Person[], id: string) =>
  id === 'aibo' ? '아마데우스' : person(people, id)
export function Avatar({ id, name }: { id: string; name: string }) {
  const hue = Array.from(id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0)
  return (
    <span
      aria-hidden
      className="aw-avatar"
      title={name}
      style={{ backgroundColor: 'hsl(' + hue + ' 26% 31%)', color: 'hsl(' + hue + ' 76% 91%)' }}
    >
      {id === 'aibo' ? <Sparkles /> : Array.from(name)[0]}
    </span>
  )
}
const PARTICIPANT_SLOTS = 4
export function ReplySummary({
  count,
  participants,
  people,
  unread,
  draft
}: {
  count: number
  participants: string[]
  people: Person[]
  unread: boolean
  draft: boolean
}) {
  const newest = [...new Set(participants)]
  const shown = newest.length > PARTICIPANT_SLOTS ? PARTICIPANT_SLOTS - 1 : PARTICIPANT_SLOTS
  const stacked = newest.slice(0, shown).reverse()
  return (
    <>
      <span className="bz-stack">
        {stacked.map((id) => (
          <Avatar key={id} id={id} name={nameOf(people, id)} />
        ))}
      </span>
      {count > 0 && <span>답글 {count}</span>}
      {unread && <span className="bz-dot" aria-label="새 답글" />}
      {draft && (
        <span data-thread-draft="">
          <Pencil />
          {count ? ' 초안' : ' 답글 초안'}
        </span>
      )}
    </>
  )
}
export function DeliveryNotice({
  row,
  retry,
  remove
}: {
  row: Row
  retry?: (m: Row) => void
  remove: (id: string) => void
}) {
  const [expired, setExpired] = useState(false)
  const [discard, warn] = useState(false)
  useEffect(() => {
    if (row.pending === 'sending') return
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(row.createdAt) + 86400000 - Date.now())
    )
    return () => clearTimeout(timer)
  }, [row.createdAt, row.pending])
  if (row.pending === 'sending') return <small role="status">전송 중…</small>
  const canRetry = retry && !expired && !row.refused
  const feedback =
    row.pending === 'unknown' ? '전송 여부를 확인하지 못했습니다.' : '메시지를 보내지 못했습니다.'
  return (
    <div className="bz-delivery">
      <span role="status">
        {feedback}
        {!retry
          ? ' 대화 보관을 해제하면 다시 보낼 수 있습니다.'
          : !canRetry && ' 내용을 복사해 새 메시지로 보내세요.'}
      </span>
      {canRetry && (
        <button title={feedback} onClick={() => retry(row)}>
          <RotateCw />
          다시 보내기
        </button>
      )}
      {discard ? (
        <span>
          이미 전달된 메시지는 남을 수 있습니다.
          <button onClick={() => remove(row.id)}>이 기기에서 지우기</button>
          <button onClick={() => warn(false)}>유지</button>
        </span>
      ) : (
        <button onClick={() => (row.pending === 'unknown' ? warn(true) : remove(row.id))}>취소</button>
      )}
    </div>
  )
}
