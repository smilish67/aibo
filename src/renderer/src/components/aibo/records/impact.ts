import { includeText, planAttachments, type Library } from './attachment-plan'
import { fingerprintStringList } from '../../../../../shared/text/string-fingerprint'
import type { ImpactRequest, ImpactResult } from '../../../../../shared/aibo/companion'
import { sourceUpdates } from './citation'
import { evidenceFacts } from './evidence-facts'
import type { AreaRecords, Note, SharedChannels, Source, Ticket, Watch } from './model'

export type Target = {
  kind: 'arcadia' | 'tickets'
  id: string
  title: string
  summary: string
  source: Source
  watch?: Watch
}

export function noteTarget(note: Note): Target | undefined {
  const edition = note.versions.at(-1)
  if (!edition?.source) {
    return
  }
  return {
    kind: 'arcadia',
    id: note.id,
    title: edition.title,
    source: edition.source,
    watch: note.watch,
    summary: [edition.title, edition.body, edition.citation].filter(Boolean).join('\n')
  }
}

export function ticketTarget(item: Ticket): Target | undefined {
  return (
    item.source && {
      kind: 'tickets',
      id: item.id,
      title: item.title,
      source: item.source,
      watch: item.watch,
      summary: [item.title, item.details, item.due].filter(Boolean).join('\n')
    }
  )
}

export function linkedChannel(channels: SharedChannels, areaId: string, source: Source) {
  if (source.kind !== 'channels' || source.replyCount === undefined) {
    return
  }
  const matches = channels.channels.flatMap((channel) =>
    channel.threads.filter((thread) => thread.id === source.id).map(() => channel)
  )
  const [channel] = matches
  if (
    matches.length === 1 &&
    channel.areaIds.includes(areaId) &&
    channels.channels.filter((c) => c.id === channel.id).length === 1
  ) {
    return channel
  }
  return undefined
}

export function inspectEvidence(
  areaId: string,
  channels: SharedChannels,
  target: Target,
  library?: Library
) {
  const { watch, summary, source } = target
  const update = sourceUpdates(channels, watch, source)
  if (!update || !watch) {
    return
  }
  const { auto } = watch
  const channelId = linkedChannel(channels, areaId, source)?.id
  const plan = planAttachments(
    areaId,
    channelId,
    watch,
    update.thread,
    source.replyCount ?? 0,
    update.added,
    library
  )
  const prior = [summary, source.quote].join('\n')
  const messages = update.added.map((m) => m.text)
  const withFiles = plan && includeText(plan, prior, messages)
  const facts = evidenceFacts(withFiles?.baseline ?? prior, withFiles?.replies ?? messages)
  const file = update.added.some((m) => m.file)
  const allowed = auto && auto.thread === source.id && channelId === auto.channel
  const baseline = plan?.send && withFiles ? withFiles.baseline : prior
  const replies = update.added.map((m, index) => {
    const content = plan?.send && withFiles ? withFiles.replies[index] : m.text
    return m.file ? `${content} [${m.file.title}]` : content
  })
  const tooLong =
    baseline.length > 6000 || replies.length > 12 || replies.some((r) => r.length > 1500)
  const key = fingerprintStringList([
    areaId,
    target.kind,
    target.id,
    source.id,
    String(source.at),
    update.channel.id,
    String(watch.through),
    auto?.token ?? '',
    auto?.model ?? '',
    baseline,
    ...(plan?.send ? [watch.files?.token ?? '', ...replies] : []),
    ...update.added.map((m) =>
      JSON.stringify([m.id, m.at, m.text, m.file?.areaId, m.file?.id, m.file?.title])
    )
  ])
  const input =
    allowed && !tooLong && (!plan?.send || withFiles)
      ? { model: auto.model, baseline, replies }
      : undefined
  const comparison = input && auto?.comparison?.key === key ? auto.comparison : undefined
  return { update, facts, file, plan, key, input, comparison, tooLong }
}

export type Evidence = NonNullable<ReturnType<typeof inspectEvidence>>
export function caution(evidence: Evidence, result: ImpactResult): boolean {
  return result.verdict === 'unchanged' && (evidence.file || evidence.facts.length > 0)
}

export function* watchedTargets(records: AreaRecords) {
  for (const note of records.notes) {
    const target = note.watch?.enabled && noteTarget(note)
    if (target && records.notes.filter((n) => n.id === note.id).length === 1) {
      yield target
    }
  }
  for (const ticket of records.tickets) {
    const target = ticket.watch?.enabled && ticketTarget(ticket)
    if (target && records.tickets.filter((t) => t.id === ticket.id).length === 1) {
      yield target
    }
  }
}

export function outcomeChanges(
  areaId: string,
  records: AreaRecords,
  channels: SharedChannels,
  library?: Library
) {
  const changes = new Map<
    string,
    { target: Target; message: string; eventId: string; replyId: string }
  >()
  for (const target of watchedTargets(records)) {
    const evidence = inspectEvidence(areaId, channels, target, library)
    if (!evidence || !linkedChannel(channels, areaId, target.source)) {
      continue
    }
    const result = evidence.comparison?.result
    const fact = evidence.facts[0]
    const index = fact?.reply ?? (result?.verdict === 'impact' ? result.reply : undefined)
    const message = fact ? `${fact.before} → ${fact.after}` : result?.reason
    const reply = index === undefined ? undefined : evidence.update.added[index]
    if (message && reply) {
      changes.set(`${target.kind}/${target.id}`, {
        target,
        message,
        replyId: reply.id,
        eventId: fingerprintStringList([
          areaId,
          target.kind,
          target.id,
          target.source.id,
          reply.id,
          reply.text
        ])
      })
    }
  }
  return changes
}

export function pendingComparisons(
  areaId: string,
  records: AreaRecords,
  channels: SharedChannels,
  library?: Library
) {
  const jobs: Job[] = []
  for (const target of watchedTargets(records)) {
    if (!target.watch?.auto) {
      continue
    }
    const evidence = inspectEvidence(areaId, channels, target, library)
    if (evidence?.input && !evidence.comparison) {
      jobs.push({
        areaId,
        kind: target.kind,
        id: target.id,
        key: evidence.key,
        input: evidence.input
      })
    }
  }
  return jobs
}

type Job = Pick<Target, 'id' | 'kind'> & { areaId: string; key: string; input: ImpactRequest }

export function applyComparison(
  areaId: string,
  records: AreaRecords,
  channels: SharedChannels,
  job: Job,
  result: ImpactResult | null,
  at: number,
  library?: Library
): AreaRecords {
  const eligible =
    areaId === job.areaId &&
    pendingComparisons(areaId, records, channels, library).some(
      (item) => item.key === job.key && item.id === job.id && item.kind === job.kind
    )
  if (
    !eligible ||
    (result &&
      (!Number.isInteger(result.reply) ||
        result.reply < 0 ||
        result.reply >= job.input.replies.length))
  ) {
    return records
  }
  function save<T extends Ticket | Note>(item: T) {
    const watch = item.watch
    if (item.id !== job.id || !watch?.auto) {
      return item
    }
    return {
      ...item,
      watch: { ...watch, auto: { ...watch.auto, comparison: { key: job.key, result, at } } }
    }
  }
  return job.kind === 'arcadia'
    ? { ...records, notes: records.notes.map(save) }
    : { ...records, tickets: records.tickets.map(save) }
}
