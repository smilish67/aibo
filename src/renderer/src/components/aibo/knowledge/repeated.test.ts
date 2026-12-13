import { expect, it } from 'vitest'
import type { WorkspaceLink } from '../area-catalog'
import type { Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { defaultHome } from '../home/home-layout'
import { defaultRecords, promoteDraft, type Note, type SharedChannels } from '../records/model'
import { savePeople, type Dispatch } from '../sessions/delegation'
import { approvedKnowledge } from './model'
import { repeatedRecords } from './repeated'

const person: Colleague = { id: 'one', name: '하루', agent: 'codex', instructions: '자막 검수' }
const other = { ...person, id: 'two' }
const workspace: WorkspaceLink = {
  key: 'local|repo::/review',
  host: 'local',
  id: 'repo::/review',
  instance: 'checkout',
  projectId: '["local","repo"]',
  title: '검수',
  project: '영상'
}
const channels: SharedChannels = { channels: [] }
const draft = { title: '자막', body: '두 줄 이내', citation: '검수표 7항' }
const note = promoteDraft({ id: 'layout', versions: [], draft }, 100)
const key = approvedKnowledge([note])[0].key

function send(at: number, changes: Partial<Dispatch> = {}): Dispatch {
  return {
    token: `00000000-0000-4000-8000-${String(at).padStart(12, '0')}`,
    clientMessageId: `receipt-${at}`,
    at,
    createdAt: 120,
    tabId: 'closed-tab',
    sessionId: 'closed-chat',
    host: workspace.host,
    worktreeId: workspace.id,
    personId: person.id,
    sender: person.name,
    agent: person.agent,
    directLabel: '검토해 줘',
    knowledgeKeys: [key],
    ...changes
  }
}

const area: Area = {
  id: '2c83b201-60e1-4e55-84a5-0b5a97863129',
  title: '편집',
  project: workspace.project,
  projectId: workspace.projectId,
  binding: workspace.key,
  instance: workspace.instance,
  archived: false,
  linkedIds: [],
  history: [],
  apps: [],
  files: [],
  layout: defaultHome(),
  people: [person, other],
  records: { ...defaultRecords(), notes: [note] },
  dispatches: [send(200), send(300)]
}

it('counts distinct sends in a closed chat once per key and ranks all repeats by latest send then count', () => {
  const notes = ['A', 'B', 'C', 'D', 'E'].map((title) => ({
    id: title,
    versions: [{ ...draft, title, approvedAt: 100 }]
  }))
  const [a, b, c, d, e] = approvedKnowledge(notes).map((entry) => entry.key)
  const dispatches = [
    send(200, { knowledgeKeys: [a, b, d] }),
    send(500, { knowledgeKeys: [c, c, d, e, e] }),
    send(300, { knowledgeKeys: [a, b, d] }),
    send(400, { knowledgeKeys: [a, c] })
  ]
  const current = { ...area, dispatches, records: { ...area.records, notes } }
  const result = repeatedRecords(current, person, channels, workspace)
  expect(result.map(({ entry, dates }) => [entry.title, dates])).toEqual([
    ['D', [500, 300, 200]],
    ['C', [500, 400]],
    ['A', [400, 300, 200]],
    ['B', [300, 200]]
  ])
})

it('uses only confirmed direct requests with an explicit matching recipient, host and workspace', () => {
  const excluded: Partial<Dispatch>[] = [
    { clientMessageId: undefined },
    { clientMessageId: null },
    { clientMessageId: ' ' },
    { directLabel: undefined },
    { setup: true },
    { origin: { kind: 'tickets', id: 't', title: 'Issue' }, directLabel: undefined },
    { origin: { kind: 'channels', id: 'c', title: 'Post' }, directLabel: undefined },
    { groupId: send(700).token },
    { acceptance: 'rejected' },
    { acceptance: 'unconfirmed' },
    { personId: undefined },
    { personId: other.id },
    { sender: '민아' },
    { agent: 'other' },
    { host: 'runtime:other' },
    { worktreeId: 'repo::/elsewhere' },
    { sessionId: '' },
    { at: Number.MAX_SAFE_INTEGER },
    { knowledgeKeys: undefined }
  ]
  const dispatches = [...area.dispatches, ...excluded.map((change, i) => send(400 + i, change))]
  expect(repeatedRecords({ ...area, dispatches }, person, channels, workspace)).toMatchObject([
    { entry: { title: '자막', version: 1 }, dates: [300, 200] }
  ])
})

it('accepts a missing host on local receipts only', () => {
  const local = { ...area, dispatches: area.dispatches.map((row) => ({ ...row, host: undefined })) }
  expect(repeatedRecords(local, person, channels, workspace)).toMatchObject([{ dates: [300, 200] }])
  expect(repeatedRecords(local, person, channels, { ...workspace, host: 'runtime:other' })).toEqual(
    []
  )
})

it('discards both sides of a conflicting token or receipt, including rows for another person', () => {
  const first = send(400)
  const second = send(500)
  const dispatches = [
    ...area.dispatches,
    first,
    send(410, { token: first.token, personId: other.id }),
    send(510, { clientMessageId: second.clientMessageId, knowledgeKeys: undefined }),
    second
  ]
  expect(repeatedRecords({ ...area, dispatches }, person, channels, workspace)).toMatchObject([
    { dates: [300, 200] }
  ])
})

it('does not carry receipts across a same-name selection, a changed role or ambiguous scope', () => {
  const changed = { ...person, instructions: '대본 수정' }
  const edited = { ...area, ...savePeople(area, [changed, other]) }
  expect(repeatedRecords(area, other, channels, workspace)).toEqual([])
  expect(repeatedRecords(area, changed, channels, workspace)).toEqual([])
  expect(repeatedRecords(edited, changed, channels, workspace)).toEqual([])
  for (const current of [
    { ...area, people: [person, changed] },
    { ...area, archived: true },
    { ...area, binding: 'another' },
    { ...area, projectId: 'another' },
    { ...area, instance: 'replacement' }
  ]) {
    expect(repeatedRecords(current, person, channels, workspace)).toEqual([])
  }
})

it('keeps only the exact current approval, without draft text, ambiguous notes or area standards', () => {
  const editing = { ...note, draft: { ...draft, body: '새 초안' } }
  const next = promoteDraft(editing, 350)
  const replacement = promoteDraft(
    { id: note.id, versions: [], draft: { ...draft, citation: '다른 근거' } },
    100
  )
  function suggest(notes: Note[]) {
    const records = { ...area.records, notes }
    return repeatedRecords({ ...area, records }, person, channels, workspace)
  }
  expect(suggest([editing])).toMatchObject([{ entry: { body: '두 줄 이내', version: 1 } }])
  expect(suggest([next])).toEqual([])
  expect(suggest([replacement])).toEqual([])
  expect(suggest([{ ...note, standard: key }])).toEqual([])
  expect(suggest([note, { ...editing, versions: [] }])).toEqual([])
  expect(suggest([{ ...editing, versions: [] }])).toEqual([])
})

it('withholds a watched approval when a new source reply needs review', () => {
  const source = {
    kind: 'channels' as const,
    id: 'thread',
    at: 50,
    title: '편집 회의',
    quote: '줄 수 결정',
    replyCount: 0
  }
  const watched = {
    ...note,
    versions: [{ ...draft, source, approvedAt: 100 }],
    watch: { enabled: true, through: 0 }
  }
  const knowledgeKeys = [approvedKnowledge([watched])[0].key]
  const current = {
    ...area,
    records: { ...area.records, notes: [watched] },
    dispatches: [send(200, { knowledgeKeys }), send(300, { knowledgeKeys })]
  }
  const replies = [{ id: 'correction', text: '세 줄로 변경', at: 400 }]
  const thread = { id: source.id, text: source.quote, at: 50, replies }
  const updated = {
    channels: [{ id: 'room', title: '검수', areaIds: [area.id], threads: [thread] }]
  }
  expect(repeatedRecords(current, person, channels, workspace)).toMatchObject([
    { dates: [300, 200] }
  ])
  expect(repeatedRecords(current, person, updated, workspace)).toEqual([])
})

it('honors per-recipient, per-edition hiding and fails closed on malformed preferences', () => {
  const hidden = [{ personId: person.id, key }]
  const next = promoteDraft({ ...note, draft }, 350)
  const nextKey = approvedKnowledge([next])[0].key
  const visible = {
    disabled: false,
    hidden: [
      { personId: other.id, key },
      { personId: person.id, key: nextKey }
    ]
  }
  expect(
    repeatedRecords({ ...area, recordHints: visible }, person, channels, workspace)
  ).toMatchObject([{ dates: [300, 200] }])
  for (const recordHints of [
    { disabled: true, hidden: [] },
    { disabled: false, hidden },
    null,
    { hidden: [] },
    { disabled: false },
    { disabled: false, hidden: [null] },
    { disabled: false, hidden: [{ personId: '', key }] }
  ]) {
    const restored: Area = JSON.parse(JSON.stringify({ ...area, recordHints }))
    expect(repeatedRecords(restored, person, channels, workspace)).toEqual([])
  }
})
