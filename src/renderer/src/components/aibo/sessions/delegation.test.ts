import { expect, it } from 'vitest'
import {
  defaultRecords,
  parseChannels,
  type Channel,
  type Message,
  type Thread,
  type Ticket
} from '../records/model'
import type { SessionTab } from './area-session-tabs'
import { noteFromReply } from './draft-from-reply'
import {
  channelOrigin,
  createReturn,
  currentOrigin,
  destinationState,
  dispatchSchema,
  recipientPrompt,
  routeForPerson,
  savePeople,
  ticketOrigin,
  type Dispatch
} from './delegation'

const area = { records: defaultRecords() }
const thread: Thread = {
  id: 'question',
  text: '@하루 두 파일을 비교해 줘.\n우선 음질부터.',
  at: 1,
  file: { id: 'audio', areaId: 'studio', title: 'B.wav' },
  replies: []
}
const channel: Channel = { id: 'audio', title: '목소리', areaIds: [], threads: [thread] }
const shared = { channels: [channel] }
const person = { id: 'haru', name: '하루', agent: 'codex' as const, instructions: '' }
const dispatch: Dispatch = {
  token: '6485762e-2e63-4b6d-b293-d31ccbd044e5',
  at: 2,
  sender: person.name,
  personId: person.id,
  agent: person.agent,
  createdAt: 1,
  tabId: 'chat',
  sessionId: 'session',
  worktreeId: 'work',
  origin: channelOrigin(channel, thread)
}

it('recognizes only a whole recipient name at the beginning of a request', () => {
  expect(recipientPrompt('@하루, 검토해 줘.', person)).toBe('@하루, 검토해 줘.')
  expect(recipientPrompt('@하루미의 제안도 검토해 줘.', person)).toBe(
    '@하루 @하루미의 제안도 검토해 줘.'
  )
})

it('refuses a stale request even when its destination and visible title are unchanged', () => {
  const stored = parseChannels(shared)
  expect(stored && currentOrigin(area, stored, dispatch.origin)).toBe(true)
  expect(currentOrigin(area, shared)).toBe(true)
  const updated = { ...thread, file: { id: 'other', areaId: 'elsewhere', title: 'B.wav' } }
  const changed = { channels: [{ ...channel, threads: [updated] }] }
  expect(currentOrigin(area, changed, dispatch.origin)).toBe(false)
  expect(createReturn(area, changed, dispatch, 'private', 3)).toBeUndefined()
  expect(
    currentOrigin(area, shared, { ...channelOrigin(channel, thread), sourceRevision: undefined })
  ).toBe(false)
})

it('never routes one confirmation to duplicate or migrated threads', () => {
  const other = { ...channel, id: 'other' }
  for (const channels of [
    [channel, other],
    [other],
    [{ ...channel, threads: [thread, thread] }],
    [channel, { ...channel, threads: [] }]
  ]) {
    expect(currentOrigin(area, { channels }, dispatch.origin)).toBe(false)
    expect(createReturn(area, { channels }, dispatch, 'private', 3)).toBeUndefined()
  }
})

it('retains the posted receipt across revisions and only resumes the same actor and discussion', () => {
  const saved = createReturn(area, shared, dispatch, 'B가 더 선명합니다.', 3)?.channels
  if (!saved) {
    throw new Error('Expected a channel reply')
  }
  const posted = saved.channels[0].threads[0]
  expect(posted.replies).toEqual([
    { id: dispatch.token, author: '하루', at: 3, text: 'B가 더 선명합니다.' }
  ])
  expect(currentOrigin(area, saved, dispatch.origin)).toBe(false)
  expect(destinationState(area, saved, dispatch)?.posted).toBe(true)
  expect(createReturn(area, saved, dispatch, 'again', 4)).toBeUndefined()

  const session: SessionTab = {
    id: 'chat',
    title: '검토',
    agent: 'codex',
    tab: {
      id: 'chat',
      entityId: 'session',
      worktreeId: 'work',
      groupId: 'group',
      contentType: 'agent-session',
      label: '검토',
      customLabel: null,
      color: null,
      sortOrder: 0,
      createdAt: 1,
      agentSessionAgent: 'codex'
    }
  }
  const next = channelOrigin(channel, posted)
  expect(routeForPerson([dispatch], [session], person, next)).toBe(session)
  expect(
    routeForPerson([dispatch], [session], person, { ...next, channelId: 'other' })
  ).toBeUndefined()
  expect(routeForPerson([dispatch], [session], { ...person, id: 'someone' }, next)).toBeUndefined()
  expect(routeForPerson([{ ...dispatch, origin: undefined }], [session], person)).toBeUndefined()
})

it('keeps ticket replies internal and refuses an edited, reassigned or ambiguous ticket', () => {
  const ticket: Ticket = {
    id: 'ticket',
    title: '검수',
    owner: '하루',
    details: 'A와 B',
    status: 'todo',
    comments: []
  }
  const row = { ...dispatch, origin: ticketOrigin(ticket) }
  const target = (tickets: Ticket[]) => ({ records: { ...area.records, tickets } })
  for (const tickets of [
    [{ ...ticket, owner: '다른 사람' }],
    [{ ...ticket, details: 'A와 C' }],
    [ticket, ticket]
  ]) {
    expect(createReturn(target(tickets), shared, row, 'private', 3)).toBeUndefined()
  }
  const result = createReturn(target([ticket]), shared, row, 'private', 3)
  expect(result?.channels).toBeUndefined()
  expect(result?.records?.tickets[0].comments).toEqual([
    { id: dispatch.token, author: '하루', text: 'private', at: 3 }
  ])
  expect(
    createReturn(target([ticket]), shared, { ...row, groupId: dispatch.token }, 'private', 3)
  ).toBeUndefined()
})

const groupId = '827fcdf6-70eb-46f2-b678-bde20c674bca'
const prior = { id: 'original', text: '기존 근거', at: 1 }
const initial = { ...thread, replies: [prior] }
const teamChannel = (replies: Message[]) => ({
  channels: [{ ...channel, threads: [{ ...initial, replies }] }]
})
const first: Dispatch = { ...dispatch, origin: channelOrigin(channel, initial), groupId }
const second: Dispatch = {
  ...first,
  token: '5b1e7908-3fce-48e8-bcd2-96939c6024eb',
  sender: '민아',
  personId: 'mina',
  tabId: 'chat-2',
  sessionId: 'session-2',
  worktreeId: 'elsewhere'
}
const third: Dispatch = {
  ...second,
  token: 'c04dd6da-26ac-4227-b112-bbb61fa5dc4b',
  sender: '세나',
  personId: 'sena',
  tabId: 'chat-3',
  sessionId: 'session-3'
}
const team = [first, second, third]

function afterReply() {
  const result = createReturn(area, teamChannel([prior]), first, '검토한 결론', 3, team)
  const persisted = parseChannels(JSON.parse(JSON.stringify(result?.channels)))
  if (!persisted) {
    throw new Error('Expected a persisted reply')
  }
  return persisted
}

it('allows independently reviewed peer replies across areas while retaining the original citation', () => {
  const saved = afterReply()
  const peers = dispatchSchema.array().parse(JSON.parse(JSON.stringify(team)))
  expect(peers[1].groupId).toBe(groupId)
  expect(JSON.stringify(saved)).not.toContain(groupId)
  expect(destinationState(area, saved, first, peers)?.posted).toBe(true)
  expect(createReturn(area, saved, first, 'duplicate', 4, peers)).toBeUndefined()
  expect(currentOrigin(area, saved, second.origin)).toBe(false)
  const source = noteFromReply(area.records, saved, second, '요약', peers).draft?.source
  expect(source?.quote).toContain('기존 근거')
  expect(source?.quote).not.toContain('검토한 결론')
  const next = createReturn(area, saved, third, '다른 의견', 4, peers)?.channels
  if (!next) {
    throw new Error('Expected another reviewed reply')
  }
  expect(
    createReturn(
      area,
      next,
      second,
      '두 번째 의견',
      5,
      peers
    )?.channels?.channels[0].threads[0].replies.map((m) => m.id)
  ).toEqual([prior.id, first.token, third.token, second.token])
  const [original, a, b] = next.channels[0].threads[0].replies
  expect(
    createReturn(area, teamChannel([original, b, a]), second, 'reordered', 5, peers)
  ).toBeUndefined()
})

it('refuses altered replies, intervening messages, unverified sibling identities and duplicate tokens', () => {
  const saved = afterReply()
  const approved = saved.channels[0].threads[0].replies[1]
  const extra = { id: 'new', at: 4, text: 'user change' }
  for (const replies of [
    [prior, { ...approved, text: 'edited' }],
    [prior, { ...approved, author: 'copied' }],
    [prior, { ...approved, reviewReceipt: undefined }],
    [prior, { ...approved, file: thread.file }],
    [prior, approved, approved],
    [prior, approved, extra],
    [prior, extra, approved],
    [{ ...prior, text: 'edited' }, approved],
    [prior, { ...approved, id: third.token }]
  ]) {
    expect(createReturn(area, teamChannel(replies), second, 'stale', 5, team)).toBeUndefined()
  }
  for (const peers of [
    [second],
    [...team, first],
    [second, { ...first, groupId: third.token }],
    [second, { ...first, origin: dispatch.origin }],
    [...team, { ...first, groupId: undefined }]
  ]) {
    expect(createReturn(area, saved, second, 'unverified', 5, peers)).toBeUndefined()
  }
  const elsewhere = {
    ...channel,
    id: 'different',
    threads: [{ ...thread, id: 'other', replies: [approved] }]
  }
  expect(
    createReturn(area, { channels: [...saved.channels, elsewhere] }, second, 'collision', 5, team)
  ).toBeUndefined()
  expect(
    createReturn(area, saved, { ...second, groupId: undefined }, 'ordinary', 5, team)
  ).toBeUndefined()
})

it('keeps direct requests when changing the model, and keeps local settings out of prompts', () => {
  const original = { people: [person], dispatches: [dispatch], companionId: person.id }
  const character = {
    modelId: 'e607c374-d794-4822-8b05-82b2dbce2e41',
    line: 'Private sample',
    voice: { uri: 'private-voice', rate: 1, pitch: 1 }
  }
  const updated = { ...person, character }
  expect(savePeople(original, [updated]).dispatches).toEqual([dispatch])
  expect(recipientPrompt('검토해 줘.', updated)).toBe('@하루 검토해 줘.')
  expect(
    savePeople(original, [{ ...updated, instructions: 'Different role' }]).dispatches?.[0].personId
  ).toBeUndefined()
  const removed = savePeople(original, [])
  expect(removed).toHaveProperty('companionId', undefined)
  expect(removed.dispatches?.[0].personId).toBeUndefined()
})
