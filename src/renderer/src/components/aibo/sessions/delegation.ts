import { z } from 'zod'
import { fingerprintString } from '../../../../../shared/text/string-fingerprint'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { Colleague } from '../colleagues/model'
import type { Area } from '../area-store'
import type { Channel, Message, SharedChannels, Thread, Ticket } from '../records/model'
import type { SessionTab } from './area-session-tabs'
import { threadAtDispatch, withReviewedReply } from './team-replies'

export const requestOrigin = z.object({
  kind: z.enum(['tickets', 'channels']),
  id: z.string().min(1),
  channelId: z.string().min(1).optional(),
  sourceRevision: z.string().min(1).optional(),
  title: z.string(),
  suggested: z.string().optional()
})
export type RequestOrigin = z.infer<typeof requestOrigin>

// Use ordered fields so parsing stored records cannot change their revision.
function messageFields({ id, text, author, at, file, reviewReceipt }: Message) {
  const fields = [id, text, author, at, file?.id, file?.areaId, file?.title]
  return reviewReceipt ? [...fields, reviewReceipt] : fields
}

export function channelOrigin(channel: Channel, thread: Thread): RequestOrigin {
  return {
    kind: 'channels',
    id: thread.id,
    channelId: channel.id,
    title: `#${channel.title} · ${thread.text.slice(0, 60)}`,
    suggested: thread.text.startsWith('@')
      ? thread.text.split('\n', 1)[0].slice(0, 120)
      : undefined,
    sourceRevision: fingerprintString(
      JSON.stringify([
        channel.id,
        channel.title,
        messageFields(thread),
        thread.replies.map(messageFields)
      ])
    )
  }
}

export function ticketOrigin(ticket: Ticket): RequestOrigin {
  const { id, title, owner, details, status, due, file, source, comments } = ticket
  return {
    kind: 'tickets',
    id,
    title,
    suggested: owner,
    sourceRevision: fingerprintString(
      JSON.stringify([
        id,
        title,
        owner,
        details,
        status,
        due,
        file?.id,
        file?.title,
        source && [
          source.kind,
          source.id,
          source.title,
          source.quote,
          source.at,
          source.replyCount
        ],
        comments.map(messageFields)
      ])
    )
  }
}

export const dispatchSchema = z
  .object({
    token: z.uuid(),
    // Missing on legacy marked prompts. Null means that a new send lacked a receipt.
    clientMessageId: z.string().min(1).nullable().optional(),
    groupId: z.uuid().optional(),
    setup: z.literal(true).optional(),
    knowledgeKeys: z.array(z.string().min(1)).optional(),
    directLabel: z.string().trim().min(1).max(100).optional(),
    at: z.number(),
    sender: z.string().min(1),
    personId: z.string().optional(),
    agent: z.string(),
    requestedModel: z.string().optional(),
    tabId: z.string(),
    createdAt: z.number(),
    sessionId: z.string(),
    host: z.string().optional(),
    worktreeId: z.string(),
    origin: requestOrigin.optional()
  })
  .refine((row) => !row.directLabel || (!row.origin && !row.groupId))
export type Dispatch = z.infer<typeof dispatchSchema>

export function samePerson(a: Colleague | undefined, b: Colleague): boolean {
  return !!a && a.chatModel === b.chatModel && sameIdentity(a, b)
}

function sameIdentity(a: Colleague, b: Colleague): boolean {
  return (
    a.id === b.id && a.name === b.name && a.instructions === b.instructions && a.agent === b.agent
  )
}

export function savePeople(
  area: Pick<Area, 'people' | 'dispatches' | 'companionId' | 'folderRules' | 'recordHints'>,
  people: Colleague[]
): Partial<Area> {
  const ids = Map.groupBy(people, (p) => p.id)
  const previous = Map.groupBy(area.people, (p) => p.id)
  function unchanged(id: string): boolean {
    const before = previous.get(id)
    const after = ids.get(id)
    return before?.length === 1 && after?.length === 1 && sameIdentity(before[0], after[0])
  }
  const hints = area.recordHints
  return {
    people,
    recordHints: hints && {
      ...hints,
      hidden: hints.hidden.filter((item) => ids.has(item.personId))
    },
    folderRules: area.folderRules?.filter((rule) => ids.has(rule.personId)),
    ...(area.companionId && !ids.has(area.companionId) ? { companionId: undefined } : {}),
    dispatches: area.dispatches.map((row) =>
      !row.personId || unchanged(row.personId) ? row : { ...row, personId: undefined }
    )
  }
}

export function matchesDispatch(row: Dispatch, tab?: Tab): tab is Tab {
  return (
    !!tab &&
    tab.contentType === 'agent-session' &&
    row.sessionId === tab.entityId &&
    row.tabId === tab.id &&
    row.createdAt === tab.createdAt &&
    row.host === tab.executionHostId &&
    row.agent === tab.agentSessionAgent &&
    row.worktreeId === tab.worktreeId
  )
}

export function sameOrigin(a?: RequestOrigin, b?: RequestOrigin): boolean {
  return (
    !!a?.id &&
    a.kind === b?.kind &&
    a.id === b.id &&
    (a.kind === 'channels'
      ? !!a.channelId && a.channelId === b.channelId
      : !a.channelId && !b.channelId)
  )
}

export function routeForPerson(
  rows: Dispatch[],
  sessions: SessionTab[],
  person: Colleague,
  origin?: RequestOrigin
): SessionTab | undefined {
  const last = rows.find(
    (r) => r.personId === person.id && r.agent === person.agent && sameOrigin(r.origin, origin)
  )
  if (
    !last ||
    rows.find((r) => r.tabId === last.tabId && r.sessionId === last.sessionId) !== last
  ) {
    return undefined
  }
  return sessions.find((s) => matchesDispatch(last, s.tab))
}

function mentions(text: string, name: string): boolean {
  return text.startsWith(`@${name}`) && /^($|[\s,.:!?])/u.test(text.slice(name.length + 1))
}

export function suggestedPerson(people: Colleague[], hint?: string): Colleague | undefined {
  const match = hint?.trim()
  if (!match) {
    return
  }
  const candidates = people.filter((p) => p.name === match || mentions(match, p.name))
  return candidates.length === 1 ? candidates[0] : undefined
}

export function recipientPrompt(text: string, person?: Colleague, knowledge?: string): string {
  const request =
    person && !mentions(text.trimStart(), person.name) ? `@${person.name} ${text}` : text
  const role = person?.instructions.trim()
  return [request, role && `동료 역할\n${role}`, knowledge].filter(Boolean).join('\n\n')
}

type RecordArea = Pick<Area, 'records'> & { dispatches?: readonly Dispatch[] }

function resolveSource(
  area: RecordArea,
  shared: SharedChannels,
  origin: RequestOrigin,
  row?: Dispatch,
  peers = area.dispatches
) {
  if (origin.kind === 'tickets') {
    const tickets = area.records.tickets.filter((t) => t.id === origin.id)
    if (tickets.length === 1 && !origin.channelId && !row?.groupId) {
      return { origin: ticketOrigin(tickets[0]), replies: tickets[0].comments }
    }
    return
  }
  let match: { channel: Channel; thread: Thread } | undefined
  for (const channel of shared.channels) {
    for (const thread of channel.threads) {
      if (thread.id !== origin.id) {
        continue
      }
      if (match || (origin.channelId && origin.channelId !== channel.id)) {
        return
      }
      match = { channel, thread }
    }
  }
  if (!match || shared.channels.filter((c) => c.id === match.channel.id).length !== 1) {
    return
  }
  const thread = row?.groupId
    ? threadAtDispatch(shared, match.thread, row, peers ?? [])
    : match.thread
  if (!thread) {
    return
  }
  const { channel } = match
  return {
    origin: channelOrigin(channel, thread),
    replies: match.thread.replies,
    snapshot: { channel, thread }
  }
}

function matchesRevision(expected: RequestOrigin, current?: RequestOrigin): boolean {
  return (
    !!current &&
    sameOrigin(expected, current) &&
    expected.sourceRevision === current.sourceRevision &&
    expected.title === current.title &&
    expected.suggested === current.suggested
  )
}

export function currentOrigin(
  area: RecordArea,
  shared: SharedChannels,
  origin?: RequestOrigin
): boolean {
  return !origin || matchesRevision(origin, resolveSource(area, shared, origin)?.origin)
}

export function destinationState(
  area: RecordArea,
  shared: SharedChannels,
  row: Dispatch,
  peers?: readonly Dispatch[]
) {
  const { origin } = row
  if (!origin) {
    return
  }
  const current = resolveSource(area, shared, origin, row, peers)
  if (!current) {
    return
  }
  const posted = current.replies.some((reply) => reply.id === row.token)
  // Publishing a reply itself advances the source's revision.
  if ((!posted || row.groupId) && !matchesRevision(origin, current.origin)) {
    return
  }
  return { posted, label: current.origin.title, snapshot: current.snapshot }
}

export function createReturn(
  area: RecordArea,
  shared: SharedChannels,
  row: Dispatch,
  text: string,
  at: number,
  peers?: readonly Dispatch[]
) {
  const state = destinationState(area, shared, row, peers)
  const origin = row.origin
  if (!state || !origin || state.posted || !text.trim()) {
    return
  }
  const comment: Message = { id: row.token, at, text: text.trim(), author: row.sender }
  if (origin.kind === 'tickets') {
    return {
      records: {
        ...area.records,
        tickets: area.records.tickets.map((item) =>
          item.id === origin.id ? { ...item, comments: [...item.comments, comment] } : item
        )
      }
    }
  }
  return {
    channels: {
      channels: shared.channels.map((channel) =>
        channel.id !== origin.channelId
          ? channel
          : {
              ...channel,
              threads: channel.threads.map((thread) =>
                thread.id === origin.id ? withReviewedReply(thread, row, comment) : thread
              )
            }
      )
    }
  }
}
