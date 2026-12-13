import { expect, it } from 'vitest'
import type { WorkspaceLink } from '../area-catalog'
import { areaDocument, areaEnvelope, type Area } from '../area-schema'
import type { Colleague } from '../colleagues/model'
import { reconnectColleague } from '../colleagues/restore'
import { savePeople } from '../colleagues/roster'
import { defaultHome, normalizeHome } from '../home/home-layout'
import { defaultRecords, parseRecords, promoteDraft } from '../records/model'
import { approvedKnowledge } from './model'
import { preferredRecords } from './preference-routing'
import type { Preference } from './preferences'
import { repeatedRecords } from './repeated'

const person: Colleague = { id: 'one', name: '하루', agent: 'codex', instructions: '자막 검수' }
const other: Colleague = { ...person, id: 'two', name: '유나' }
const workspace: WorkspaceLink = {
  key: 'local|repo::/review',
  host: 'local',
  id: 'repo::/review',
  instance: 'checkout',
  projectId: '["local","repo"]',
  title: '검수',
  project: '영상'
}
const draft = { body: '두 줄 이내', citation: '검수표 7항' }
const notes = ['A', 'B', 'C', 'D', 'E'].map((title) =>
  promoteDraft({ id: title, versions: [], draft: { ...draft, title } }, 100)
)
const [a, b, c, d, e] = approvedKnowledge(notes).map((entry) => entry.key)
const phrase = '자막 검토'
const request = '이번 편 자막 검토 부탁해'

function rule(key: string, changes: Partial<Preference> = {}): Preference {
  return { personId: person.id, key, phrase, confirmedAt: 400, ...changes }
}

const mine = rule(d)
const theirs = rule(d, { personId: other.id })
const area: Area = {
  id: '2c83b201-60e1-4e55-84a5-0b5a97863129',
  title: workspace.title,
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
  preferences: [mine, theirs],
  records: { ...defaultRecords(), notes: [notes[0], notes[2], notes[1], notes[4], notes[3]] },
  dispatches: [200, 300].map((at) => ({
    token: `00000000-0000-4000-8000-${String(at).padStart(12, '0')}`,
    clientMessageId: `receipt-${at}`,
    at,
    createdAt: 120,
    tabId: 'tab',
    sessionId: 'chat',
    host: workspace.host,
    worktreeId: workspace.id,
    personId: person.id,
    sender: person.name,
    agent: person.agent,
    directLabel: '검토해 줘',
    knowledgeKeys: [a, b, c, d, e]
  }))
}

function route(current: Area, text = request, recipient = person) {
  const records = repeatedRecords(current, recipient, { channels: [] }, workspace)
  return preferredRecords(records, current.preferences, recipient.id, text).map(
    ({ entry, preference }) => [entry.title, preference]
  )
}

function restore(value: unknown): Area {
  const raw = areaEnvelope.parse(value)
  const records = parseRecords(raw.records)
  if (!records) {
    throw new Error('Invalid fixture')
  }
  return { ...raw, layout: normalizeHome(raw.layout), records }
}

it('ranks matches before ordinary repeats, retaining input order in both groups before limiting', () => {
  const preferences = [mine, rule(a, { phrase: '대본 수정' }), rule(e)]
  const current = { ...area, preferences }
  expect(route(current)).toEqual([
    ['E', rule(e)],
    ['D', mine],
    ['C', undefined]
  ])
  expect(route(current, '음성 확인')).toEqual([
    ['C', undefined],
    ['B', undefined]
  ])
  expect(route({ ...area, preferences: undefined })).toEqual([
    ['A', undefined],
    ['C', undefined],
    ['B', undefined]
  ])
})

it('does not suppress or prioritize a repeat for a different recipient or edition', () => {
  const next = promoteDraft({ ...notes[0], draft: { ...draft, title: 'A' } }, 350)
  const later = rule(approvedKnowledge([next])[0].key, { phrase: '다른 요청' })
  const preferences = [later, theirs, rule(b, { personId: other.id, phrase: '다른 요청' })]
  expect(route({ ...area, preferences })).toEqual([
    ['A', undefined],
    ['C', undefined],
    ['B', undefined]
  ])
})

it('cannot revive a hidden edition, lost receipt or superseded approval through a saved match', () => {
  const current = { ...area, records: { ...area.records, notes: [notes[3]] } }
  expect(route(current)).toEqual([['D', mine]])
  const hidden = [{ personId: person.id, key: d }]
  expect(route({ ...current, recordHints: { disabled: false, hidden } })).toEqual([])
  expect(route({ ...current, dispatches: area.dispatches.slice(1) })).toEqual([])
  const next = promoteDraft({ ...notes[3], draft: { ...draft, title: 'D' } }, 500)
  expect(route({ ...current, records: { ...area.records, notes: [next] } })).toEqual([])
})

it('round-trips preferences within their own area and keeps legacy areas unconfigured', () => {
  const saved = areaDocument(restore(area))
  expect(saved.preferences).toEqual([mine, theirs])
  const another = { ...saved, id: '77d75d67-9f5b-4bf3-95c1-101a38a943ee', preferences: undefined }
  expect(restore(another).preferences).toBeUndefined()
  expect(route(restore(saved))).toEqual([
    ['D', mine],
    ['A', undefined],
    ['C', undefined]
  ])
})

it('removes only the affected preferences on deletion or a change of identity', () => {
  const changes: Colleague[][] = [
    [other],
    [{ ...person, name: '나리' }, other],
    [{ ...person, instructions: '대본 수정' }, other],
    [{ ...person, agent: 'claude' }, other]
  ]
  for (const people of changes) {
    const edited = { ...area, ...savePeople(area, people) }
    expect(edited.preferences).toEqual([theirs])
  }
})

it('retains preferences for model and appearance edits', () => {
  const character = { line: '안녕', voice: { uri: 'local', rate: 1, pitch: 1 } }
  for (const edited of [
    { ...person, chatModel: 'new-model' },
    { ...person, character }
  ]) {
    const current = { ...area, ...savePeople(area, [edited, other]) }
    expect(current.preferences).toEqual([mine, theirs])
    expect(route(current, request, edited)[0]).toEqual(['D', mine])
    if (edited.chatModel) {
      expect(route(current, request, person)).toEqual([])
    }
  }
})

it('keeps unavailable colleagues inert across unrelated edits and resets rules on reconnection', () => {
  const missing = { ...person, agent: 'org.example.retired' }
  const saved = restore({ ...area, people: [missing, other] })
  const edited = { ...saved, ...savePeople(saved, [{ ...other, chatModel: 'new-model' }]) }
  expect(edited.preferences).toEqual([mine, theirs])
  expect(route(edited)).toEqual([])
  const patch = reconnectColleague(edited, edited.missingBrains![0], 'codex', ['codex'])
  expect({ ...edited, ...patch }.preferences).toEqual([theirs])
})
