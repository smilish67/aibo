// @orca-isolated-worker The area store retains its profile and revision map across tests.
import { afterEach, expect, it, vi } from 'vitest'
import * as persistence from '../area-persistence'
import { areaEnvelope } from '../area-schema'
import { checkAreaWrites, loadAreas, updateArea, useAreas } from '../area-store'
import { hasCopyReference } from '../files/appearance-copies'
import { defaultHome } from '../home/home-layout'
import { defaultRecords } from '../records/model'
import { savePeople } from './roster'
import { colleagueSchema } from './model'
import { reconnectColleague } from './restore'

const id = '77d75d67-9f5b-4bf3-95c1-101a38a943ee'
const modelId = 'b454f447-c87e-4562-88d3-cf92dd88e5da'
const missing = {
  id: 'first',
  name: '하루',
  instructions: '대조',
  agent: 'org.example.retired',
  chatModel: 'old',
  character: {
    modelId,
    line: '안녕',
    voice: { uri: 'local', rate: 1, pitch: 1 },
    motion: { name: '시작', steps: [{ ms: 550, nod: 12, turn: 0, tilt: -5, smile: 30 }] },
    playOnRequest: true
  }
}
const native = { id: 'second', name: '두리', instructions: '분석', agent: 'codex' }
const receipt = {
  token: 'e56cf42f-3fa8-4c68-8a94-8d483c21289b',
  clientMessageId: 'receipt',
  at: 1,
  sender: missing.name,
  agent: missing.agent,
  personId: missing.id,
  tabId: 'tab',
  createdAt: 1,
  sessionId: 'chat',
  host: 'local',
  worktreeId: 'tree'
}
const original = {
  id,
  title: 'Area 1',
  project: 'p',
  projectId: 'repo',
  binding: 'local|repo::fixture',
  archived: false,
  linkedIds: [],
  history: [],
  people: [missing, native],
  records: defaultRecords(),
  layout: defaultHome(),
  dispatches: [receipt],
  apps: [],
  files: [],
  defaultBrain: missing.agent,
  companionId: missing.id,
  folderRules: [{ personId: missing.id, extension: 'pdf', category: 'documents' }],
  recordHints: { disabled: false, hidden: [{ personId: missing.id, key: 'hidden' }] }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps a legacy roster and unaffected connections readable when an external choice is invalid', () => {
  const registrationId = 'brain:1234567890abcdef1234567890abcdef'
  const legacy = { ...native, id: 'member:1' }
  const valid = { personId: native.id, registrationId }
  const saved = areaEnvelope.parse({
    ...original,
    people: [legacy, native],
    externalBrains: [
      { personId: legacy.id, registrationId },
      valid,
      { personId: 'third', registrationId: 'old' }
    ]
  })
  expect(saved.people).toEqual([legacy, native])
  expect(saved.externalBrains).toEqual([valid])
  expect(savePeople(saved, [saved.people[0]]).externalBrains).toEqual([])
})

it('preserves unavailable colleagues and their data across other edits and requires an explicit fresh connection', async () => {
  vi.stubGlobal('BroadcastChannel', undefined)
  vi.stubGlobal('window', {
    api: { orcaProfiles: { list: async () => ({ activeProfileId: 'test' }) } }
  })
  const second = { ...original, id: 'e1a26afc-86f1-49f3-84f1-a73fb56d96c3', people: [native] }
  let saved: unknown = original
  let revision = 1
  vi.spyOn(persistence, 'readDocuments').mockImplementation(async () => [
    { key: id, value: structuredClone(saved), revision },
    { key: second.id, value: second, revision: 1 }
  ])
  vi.spyOn(persistence, 'saveDocument').mockImplementation(
    async (profile, key, value, expected) => {
      expect([profile, key, expected]).toEqual(['test', id, revision])
      saved = structuredClone(value)
      return ++revision
    }
  )
  await loadAreas()
  const state = useAreas.getState()
  expect(state.error).toBeNull()
  expect(state.areas).toHaveLength(2)
  const initial = state.areas[0]
  expect(initial.people).toEqual([native])
  expect(initial.defaultBrain).toBeUndefined()
  expect(initial.missingBrains?.[0].person).toEqual(missing)
  expect(hasCopyReference(initial, modelId)).toBe(true)
  expect(colleagueSchema.safeParse(missing).success).toBe(false)
  const edited = { ...initial.people[0], name: '나리' }
  updateArea(id, savePeople(initial, [edited]))
  expect(await checkAreaWrites()).toBe(true)
  expect(saved).toMatchObject({ ...original, people: [missing, edited] })
  expect(saved).not.toHaveProperty('missingBrains')
  await loadAreas()
  const area = useAreas.getState().areas[0]
  const item = area.missingBrains![0]
  expect(reconnectColleague(area, initial.missingBrains![0], 'codex', ['codex'])).toBeUndefined()
  expect(reconnectColleague(area, item, 'codex', [])).toBeUndefined()
  expect(reconnectColleague({ ...area, archived: true }, item, 'codex', ['codex'])).toBeUndefined()
  expect(
    reconnectColleague({ ...area, people: [{ ...edited, name: missing.name }] }, item, 'codex', [
      'codex'
    ])
  ).toBeUndefined()
  const patch = reconnectColleague(area, item, 'codex', ['codex'])
  expect(patch).toBeDefined()
  updateArea(id, patch!)
  expect(await checkAreaWrites()).toBe(true)
  await loadAreas()
  const restored = useAreas.getState().areas[0]
  expect(restored.missingBrains).toBeUndefined()
  expect(restored.people).toEqual([{ ...missing, agent: 'codex', chatModel: undefined }, edited])
  expect(restored.companionId).toBe(missing.id)
  expect(restored.folderRules).toEqual(original.folderRules)
  expect(restored.dispatches).toEqual([{ ...receipt, personId: undefined }])
})

it('isolates a damaged gesture at load while rejecting the same invalid edit', () => {
  const character = {
    ...missing.character,
    motion: { name: '시작', steps: [] },
    playOnRequest: 'yes'
  }
  const edited = { ...native, character }
  expect(colleagueSchema.safeParse(edited).success).toBe(false)
  const restored = areaEnvelope.parse({ ...original, people: [edited] })
  expect(restored.people[0].character).toEqual({
    modelId,
    line: '안녕',
    voice: { uri: 'local', rate: 1, pitch: 1 }
  })
})

it('does not interpret malformed data as an unavailable brain', () => {
  for (const agent of ['bad\nkey', '../cmd', '', 123, null, 'x'.repeat(129)]) {
    expect(areaEnvelope.safeParse({ ...original, people: [{ ...missing, agent }] }).success).toBe(
      false
    )
  }
  expect(
    areaEnvelope.safeParse({ ...original, people: [{ ...missing, command: 'bad' }] }).success
  ).toBe(false)
})
