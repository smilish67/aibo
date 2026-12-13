import { expect, it } from 'vitest'
import {
  applyComparison,
  pendingComparisons,
  inspectEvidence,
  noteTarget,
  caution,
  outcomeChanges
} from './impact'
import {
  defaultRecords,
  parseRecords,
  promoteDraft,
  type AreaRecords,
  type SharedChannels
} from './model'
import { availableNotes } from '../knowledge/standards'

const auto = {
  model: 'local',
  channel: 'voice',
  thread: 'topic',
  token: '48eab495-c207-429f-87a5-6b09df0c234b'
}
const source = {
  kind: 'channels' as const,
  id: 'topic',
  title: 'voice',
  quote: '영상을 7초로 제한',
  at: 1,
  replyCount: 0
}
const version = {
  title: '자막',
  body: '내레이션을 넣고 7초로 편집',
  citation: '',
  source,
  approvedAt: 2
}
const note = { id: 'note', watch: { enabled: true, through: 0, auto }, versions: [version] }
const reply = { id: 'response', at: 3, text: '성우가 참여하지 못합니다' }
const records: AreaRecords = { ...defaultRecords(), notes: [note] }
function discussion(replies = [reply], areaIds = ['studio']): SharedChannels {
  return {
    channels: [
      {
        id: 'voice',
        title: '더빙',
        areaIds,
        threads: [{ id: 'topic', text: source.quote, at: 1, replies }]
      }
    ]
  }
}
const result = { verdict: 'impact' as const, reason: '녹음할 사람이 없습니다.', reply: 0 }

it('keeps an assessment attached to the reviewed snapshot across restart without changing the approval or unlocking it', () => {
  const channels = discussion()
  const [job] = pendingComparisons('studio', records, channels)
  expect(job.input.replies).toEqual(['성우가 참여하지 못합니다'])
  const saved = applyComparison('studio', records, channels, job, result, 4)
  const restored = parseRecords(JSON.parse(JSON.stringify(saved)))
  expect(restored?.notes[0].watch?.auto?.comparison?.result).toEqual(result)
  expect(saved.notes[0].versions).toBe(note.versions)
  expect(availableNotes(saved.notes, channels)).toEqual([])
  expect(pendingComparisons('studio', restored ?? records, channels)).toEqual([])
  expect(applyComparison('studio', saved, channels, job, result, 6)).toBe(saved)
  expect(
    pendingComparisons(
      'studio',
      saved,
      discussion([reply, { id: 'new', at: 6, text: '대역을 찾았습니다' }])
    )
  ).toHaveLength(1)
})

it('rejects delayed replies after source, recipient, scope or consent changes, and requires fresh consent after approval', () => {
  const [job] = pendingComparisons('studio', records, discussion())
  const another = { ...note, watch: { ...note.watch, auto: { ...auto, model: 'new' } } }
  const next = promoteDraft({ ...note, draft: { ...version, body: '무음으로 편집' } }, 5)
  expect(next.watch?.auto).toBeUndefined()
  for (const updated of [
    another,
    next,
    { ...note, watch: undefined },
    { ...note, watch: { ...note.watch, through: 1 } }
  ]) {
    const changed = { ...records, notes: [updated] }
    expect(applyComparison('studio', changed, discussion(), job, result, 6)).toBe(changed)
  }
  for (const channels of [
    discussion([{ ...reply, text: '성우가 참여합니다' }]),
    discussion([reply], ['different']),
    { channels: [...discussion().channels, ...discussion().channels] }
  ]) {
    expect(applyComparison('studio', records, channels, job, result, 6)).toBe(records)
  }
  expect(applyComparison('studio', records, discussion(), job, { ...result, reply: 1 }, 6)).toBe(
    records
  )
  expect(
    pendingComparisons('studio', records, discussion([{ ...reply, text: '가'.repeat(1501) }]))
  ).toEqual([])
})

it('does not hide a new attachment behind a negative verdict and does not loop on transport errors', () => {
  const scope = discussion()
  scope.channels[0].threads[0].replies[0] = {
    ...reply,
    file: { id: 'sound', areaId: 'studio', title: '목소리.wav' }
  }
  const [job] = pendingComparisons('studio', records, scope)
  expect(job.input.replies).toEqual(['성우가 참여하지 못합니다 [목소리.wav]'])
  const target = noteTarget(note)
  const evidence = target && inspectEvidence('studio', scope, target)
  expect(evidence && caution(evidence, { ...result, verdict: 'unchanged' })).toBe(true)
  const saved = applyComparison('studio', records, scope, job, null, 5)
  expect(pendingComparisons('studio', saved, scope)).toEqual([])
  expect(availableNotes(saved.notes, scope)).toEqual([])
})

it('keeps a comparable numerical change visible when the model misses it, goes offline, or is never connected', () => {
  const scope = discussion([{ ...reply, text: '5초로 변경했습니다' }])
  const notes = [
    {
      ...note,
      versions: [{ ...version, title: '영상', body: '7초', source: { ...source, quote: '7초' } }]
    }
  ]
  const baseline = { ...records, notes }
  const [job] = pendingComparisons('studio', baseline, scope)
  const automatic = applyComparison(
    'studio',
    baseline,
    scope,
    job,
    { ...result, verdict: 'unchanged', reason: '달라진 점이 없습니다.' },
    4
  )
  const failed = applyComparison('studio', baseline, scope, job, null, 4)
  const offline = { ...records, notes: [{ ...notes[0], watch: { enabled: true, through: 0 } }] }
  const changes = [baseline, automatic, failed, offline].map((current) =>
    outcomeChanges('studio', current, scope).get('arcadia/note')
  )
  expect(changes.map((item) => item?.message)).toEqual([
    '7초 → 5초',
    '7초 → 5초',
    '7초 → 5초',
    '7초 → 5초'
  ])
  expect(new Set(changes.map((item) => item?.eventId)).size).toBe(1)
})
