import type { AreaRecords, Channel, Source, Thread, SharedChannels, Watch, Message } from './model'

export function stamp(time: number): string {
  return new Date(time).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
}

export function channelSource(channel: Channel, thread: Thread, at: number): Source {
  return {
    id: thread.id,
    title: `#${channel.title} · ${thread.text.slice(0, 60)}`,
    kind: 'channels',
    at,
    replyCount: thread.replies.length,
    quote: [thread, ...thread.replies]
      .map(
        (m) =>
          `${stamp(m.at)}  ${m.author ? `${m.author} · ` : ''}${m.text}${m.file ? ` [${m.file.title}]` : ''}`
      )
      .join('\n')
  }
}

const changes =
  /정정|변경|바뀌|바뀐|수정|교체|보류|취소|지연|누락|오류|초과|실패|연기|가격\s*(?:인하|인상)|달라|문제|불가|장애|\d{1,12}(?:[,.]\d{1,12})?\s*(?:원|만\s*원|시간|분|초|시|일|월|개월|개|명|퍼센트|%|ms|kg)|\d{4}[-./]\s*\d{1,2}[-./]\s*\d{1,2}|\d{1,2}:\d{2}|\b(?:changed?|updated?|reschedule[d]?|cancelled|error|delay|revised|failed)\b/iu
const unchanged = /(?:바뀐\s*점|변경|수정|문제|오류)\s*(?:사항|점|은|이)?\s*없|no changes?/giu
function comparable(text: string) {
  return text.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
}

function reviewEvidence(thread: Thread, through: number, includeTextThrough: number): Message[] {
  const seenText = new Set<string>()
  const seenFiles = new Set<string>()
  const evidence: Message[] = []
  for (const [index, m] of [thread, ...thread.replies].entries()) {
    const text = comparable(m.text)
    const file = m.file && JSON.stringify([m.file.areaId, m.file.id])
    if (
      index > through &&
      ((file && !seenFiles.has(file)) ||
        (!seenText.has(text) &&
          (index <= includeTextThrough || changes.test(text.replace(unchanged, '')))))
    ) {
      evidence.push(m)
    }
    seenText.add(text)
    if (file) {
      seenFiles.add(file)
    }
  }
  return evidence
}

export function sourceUpdates(channels: SharedChannels, watch?: Watch, source?: Source) {
  if (!watch?.enabled || source?.kind !== 'channels' || source.replyCount === undefined) {
    return undefined
  }
  const through = Math.max(watch.through, source.replyCount)
  for (const channel of channels.channels) {
    const thread = channel.threads.find((t) => t.id === source.id)
    if (!thread || thread.replies.length <= through) {
      continue
    }
    const added = reviewEvidence(
      thread,
      through,
      watch.auto ? thread.replies.length : (watch.includeTextThrough ?? 0)
    )
    if (added.length) {
      return { thread, channel, added }
    }
  }
  return undefined
}

export type PendingReview = { kind: 'tickets' | 'arcadia'; id: string; title: string }
export function pendingReviews(records: AreaRecords, channels: SharedChannels): PendingReview[] {
  const pending: PendingReview[] = []
  for (const ticket of records.tickets) {
    if (sourceUpdates(channels, ticket.watch, ticket.source)) {
      pending.push({ kind: 'tickets', id: ticket.id, title: ticket.title })
    }
  }
  for (const note of records.notes) {
    const edition = note.versions.at(-1)
    if (edition && sourceUpdates(channels, note.watch, edition.source)) {
      pending.push({ kind: 'arcadia', id: note.id, title: edition.title })
    }
  }
  return pending
}
