import { expect, it } from 'vitest'
import type { AreaFile } from '../files/file-library'
import type { Reading } from '../files/document-text'
import type { Library } from './attachment-plan'
import {
  applyComparison,
  inspectEvidence,
  outcomeChanges,
  pendingComparisons,
  ticketTarget
} from './impact'
import {
  defaultRecords,
  parseRecords,
  type AreaRecords,
  type SharedChannels,
  type Watch
} from './model'

const original: AreaFile = { id: 'base', title: 'original.txt', addedAt: 1, kind: 'text', size: 16 }
const revised: AreaFile = { id: 'edit', title: 'revised.txt', addedAt: 3, kind: 'text', size: 15 }
const library: Library = {
  files: [original, revised],
  readings: new Map<AreaFile, Reading>([
    [original, { state: 'read', text: '예산 20만 원' }],
    [revised, { state: 'read', text: '예산 25만원' }]
  ])
}
const thread = {
  id: 'topic',
  text: '견적',
  at: 1,
  file: { areaId: 'studio', id: 'base', title: 'original.txt' },
  replies: [
    { id: 'comment', text: '확인했습니다', at: 2 },
    {
      id: 'answer',
      text: '다시 보냅니다',
      at: 3,
      file: { areaId: 'studio', id: 'edit', title: 'revised.txt' }
    }
  ]
}
const channels: SharedChannels = {
  channels: [{ id: 'cost', title: '제작비', areaIds: ['studio', 'remote'], threads: [thread] }]
}
const auto = {
  model: 'local',
  channel: 'cost',
  thread: 'topic',
  token: '48eab495-c207-429f-87a5-6b09df0c234b'
}
const files: NonNullable<Watch['files']> = {
  area: 'studio',
  channel: 'cost',
  thread: 'topic',
  token: 'a920fd57-b4a6-4d16-9bdc-a5d68d393f35',
  original: [['studio', 'base', 'original.txt']]
}
const metadata = { enabled: true, through: 0, auto }
const local = { ...metadata, files }
const shared = { ...local, auto: { ...auto, sendFiles: files.token } }
const result = { verdict: 'unchanged' as const, reason: '조건이 같습니다.', reply: 1 }

function records(watch: Watch): AreaRecords {
  return {
    ...defaultRecords(),
    tickets: [
      {
        id: 'ticket',
        title: '검토',
        details: '',
        owner: '',
        status: 'todo',
        comments: [],
        watch,
        source: {
          kind: 'channels',
          id: 'topic',
          title: '제작비',
          quote: '견적 [original.txt]',
          at: 1,
          replyCount: 0
        }
      }
    ]
  }
}

function evidence(watch: Watch, scope = channels) {
  const target = ticketTarget(records(watch).tickets[0])
  if (!target) {
    throw new Error('Missing ticket source')
  }
  return inspectEvidence('studio', scope, target, library)
}

it('keeps cached bodies private and reuses a metadata assessment when only local reading is enabled', () => {
  const first = evidence(metadata)
  expect(first?.plan).toBeUndefined()
  expect(first?.facts).toEqual([])
  expect(first?.input).toEqual({
    model: 'local',
    baseline: '검토\n견적 [original.txt]',
    replies: ['확인했습니다', '다시 보냅니다 [revised.txt]']
  })
  expect(evidence(local)?.facts).toEqual([{ before: '20만 원', after: '25만원', reply: 1 }])
  const [job] = pendingComparisons('studio', records(metadata), channels, library)
  expect(pendingComparisons('studio', records(local), channels, library)).toEqual([job])
  const saved = applyComparison('studio', records(local), channels, job, result, 4, library)
  expect(pendingComparisons('studio', saved, channels, library)).toEqual([])
  const offline = records({ ...local, auto: undefined })
  expect(outcomeChanges('studio', offline, channels, library).get('tickets/ticket')?.message).toBe(
    '20만 원 → 25만원'
  )
})

it('sends complete bodies at their original positions and restores the decision without storing those bodies', () => {
  const before = records(shared)
  const [job] = pendingComparisons('studio', before, channels, library)
  expect(job.input).toEqual({
    model: 'local',
    baseline: '검토\n견적 [original.txt]\n예산 20만 원',
    replies: ['확인했습니다', '다시 보냅니다\n예산 25만원 [revised.txt]']
  })
  const saved = applyComparison('studio', before, channels, job, result, 4, library)
  const serialized = JSON.stringify(saved)
  expect(serialized).not.toMatch(/예산|20만 원|25만원/u)
  const restored = parseRecords(JSON.parse(serialized))
  expect(restored?.tickets[0].watch?.auto?.comparison?.result).toEqual(result)
  expect(pendingComparisons('studio', restored ?? before, channels, library)).toEqual([])
  expect(outcomeChanges('studio', saved, channels, library).get('tickets/ticket')?.message).toBe(
    '20만 원 → 25만원'
  )
})

it('never sends a partial comparison or accepts late results against missing, ambiguous or unreadable copies', () => {
  const current = records(shared)
  const [job] = pendingComparisons('studio', current, channels, library)
  const unavailable: Reading = { state: 'unreadable' }
  const incomplete: Library[] = [
    { ...library, files: [original] },
    { ...library, files: [original, revised, { ...revised }] },
    { ...library, files: [original, { ...revised, addedAt: 5 }] },
    { ...library, readings: new Map(library.readings).set(revised, unavailable) },
    {
      ...library,
      readings: new Map(library.readings).set(revised, { state: 'read', text: '가'.repeat(1800) })
    }
  ]
  for (const copies of incomplete) {
    expect(pendingComparisons('studio', current, channels, copies)).toEqual([])
    expect(applyComparison('studio', current, channels, job, result, 5, copies)).toBe(current)
  }
})

it('rejects a cross-area reply or a substituted original even in a channel shared by both areas', () => {
  const current = records(shared)
  const [job] = pendingComparisons('studio', current, channels, library)
  const foreign = structuredClone(channels)
  foreign.channels[0].threads[0].replies[1].file = {
    areaId: 'remote',
    id: 'edit',
    title: 'revised.txt'
  }
  const renamed = structuredClone(channels)
  renamed.channels[0].threads[0].file = { ...thread.file, title: 'other.txt' }
  expect(evidence(shared, foreign)?.plan).toMatchObject({ issue: 'scope', attachments: [] })
  expect(evidence(shared, renamed)?.plan).toMatchObject({ issue: 'original', attachments: [] })
  for (const scope of [foreign, renamed]) {
    expect(pendingComparisons('studio', current, scope, library)).toEqual([])
    expect(applyComparison('studio', current, scope, job, result, 5, library)).toBe(current)
  }
})

it('invalidates in-flight model jobs on revocation, a new grant, or changed text under the same name', () => {
  const current = records(shared)
  const [job] = pendingComparisons('studio', current, channels, library)
  const renewed = { ...shared, files: { ...files, token: '9b50b646-731e-40d3-8ea5-b97da40a5032' } }
  for (const watch of [metadata, local, renewed]) {
    const next = records(watch)
    expect(evidence(watch)?.input?.replies).toEqual(['확인했습니다', '다시 보냅니다 [revised.txt]'])
    expect(applyComparison('studio', next, channels, job, result, 5, library)).toBe(next)
  }
  const changed = {
    ...library,
    readings: new Map(library.readings).set(revised, { state: 'read', text: '예산 27만원' })
  }
  expect(applyComparison('studio', current, channels, job, result, 5, changed)).toBe(current)
})
