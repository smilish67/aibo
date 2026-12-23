/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Adapted grouping, catch-up, avatar stacking and delivery feedback to Aibo ISO timestamps, transport, Korean labels and Lucide.
 * 2026-12-20: Resolve reply avatar titles through the channel workspace.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/message-grouping.ts
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/JumpToLatestButton.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ReplySummary.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/DeliveryNotice.tsx
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/delivery.ts
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { ArrowDown, Pencil, Sparkles, RotateCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { locale, tr } from '@aibo/words'
import type { Row } from '../feed.ts'
import { useBuzz } from './context.ts'

export const calendarDay = (at: string) => new Date(at).toDateString()
export const clock = (at: string) =>
  new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false })
export function dateLabel(at: string) {
  const date = new Date(at)
  const now = new Date()
  if (calendarDay(at) === now.toDateString()) return tr('Today')
  now.setDate(now.getDate() - 1)
  if (calendarDay(at) === now.toDateString()) return tr('Yesterday')
  return date.toLocaleDateString(locale(), {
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
  const label =
    newMessageCount > 0
      ? tr('{newMessageCount} new {newMessageCount/message/messages}', { newMessageCount })
      : tr('Jump to the latest')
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
  unread,
  draft
}: {
  count: number
  participants: string[]
  unread: boolean
  draft: boolean
}) {
  const { nameOf } = useBuzz()
  const newest = [...new Set(participants)]
  const shown = newest.length > PARTICIPANT_SLOTS ? PARTICIPANT_SLOTS - 1 : PARTICIPANT_SLOTS
  const stacked = newest.slice(0, shown).reverse()
  return (
    <>
      <span className="bz-stack">
        {stacked.map((id) => (
          <Avatar key={id} id={id} name={nameOf(id)} />
        ))}
      </span>
      {count > 0 && <span>{tr('{count} {count/reply/replies}', { count })}</span>}
      {unread && <span className="bz-dot" aria-label={tr('New reply')} />}
      {draft && (
        <span data-thread-draft="">
          <Pencil />
          {count ? ' ' + tr('Draft') : ' ' + tr('Draft reply')}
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
  if (row.pending === 'sending') return <small role="status">{tr('Sending…')}</small>
  const canRetry = retry && !expired && !row.refused
  const feedback =
    row.pending === 'unknown' ? tr("Can't tell whether it was sent.") : tr("Couldn't send the message.")
  return (
    <div className="bz-delivery">
      <span role="status">
        {feedback}
        {!retry
          ? tr(' Take the conversation out of the archive to send it again.')
          : !canRetry && tr(' Copy the text and send it as a new message.')}
      </span>
      {canRetry && (
        <button title={feedback} onClick={() => retry(row)}>
          <RotateCw />
          {tr('Send again')}
        </button>
      )}
      {discard ? (
        <span>
          {tr('A message that already arrived may stay.')}
          <button onClick={() => remove(row.id)}>{tr('Remove from this device')}</button>
          <button onClick={() => warn(false)}>{tr('Keep')}</button>
        </span>
      ) : (
        <button onClick={() => (row.pending === 'unknown' ? warn(true) : remove(row.id))}>
          {tr('Cancel')}
        </button>
      )}
    </div>
  )
}
