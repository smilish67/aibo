import { assert, expect, it } from 'vitest'
import {
  defaultRecords,
  parseRecords,
  promoteDraft,
  recordContext,
  type Note
} from '../records/model'
import { projectContext } from '../studio/artifact'
import { approvedKnowledge, knowledgeText, selectedKnowledgeValid, sentEdition } from './model'
import { standardKeys } from './standards'

const evidence: Note = {
  id: 'private-evidence-id',
  versions: [{ title: '비공개 평가표', body: '이전 점수', citation: '원본 1행', approvedAt: 100 }]
}
const decision = promoteDraft(
  {
    id: 'decision',
    versions: [{ title: '이전 결정', body: '후보 A', citation: '이전 회의', approvedAt: 120 }],
    draft: {
      title: '녹음 결정',
      body: '후보 B',
      citation: '검수 완료',
      links: [{ noteId: evidence.id, version: 1 }]
    }
  },
  200
)
const revised = promoteDraft(
  {
    ...evidence,
    draft: {
      title: '비공개 재평가',
      body: '새 점수',
      citation: '원본 2행',
      links: [{ noteId: decision.id, version: 2 }]
    }
  },
  300
)
const editing: Note = {
  ...revised,
  draft: { title: '내부 초안', body: '추가 점수', citation: '원본 3행' }
}
const approval = approvedKnowledge([decision])[0]

it('sends only the selected approval even when its evidence now links back to it', () => {
  const records = parseRecords({ ...defaultRecords(), notes: [decision, editing] })
  assert.isDefined(records)
  const { notes } = records
  expect(notes[0].versions[1].links).toEqual([{ noteId: 'private-evidence-id', version: 1 }])
  expect(notes[1].versions[1].links).toEqual([{ noteId: 'decision', version: 2 }])
  const prompt = knowledgeText(notes, [approval.key])
  expect(prompt).toContain('녹음 결정')
  expect(prompt).toContain('후보 B')
  expect(prompt).toContain('검수 완료')
  expect(prompt).not.toMatch(
    /이전|후보 A|비공개|점수|원본|내부 초안|private-evidence-id|decision|noteId|links/
  )
})

it('keeps the selected standard and its session receipt stable when only a linked note changes', () => {
  const pinned = { ...decision, standard: approval.key }
  const keys = [approval.key]
  const original = knowledgeText([pinned, evidence], keys)
  const notes = [editing, pinned]
  expect(standardKeys(notes, { channels: [] })).toEqual(keys)
  expect(selectedKnowledgeValid(notes, keys)).toBe(true)
  expect(sentEdition(notes, approval.key)).toEqual({ entry: approval, current: true })
  expect(knowledgeText(notes, keys)).toBe(original)
})

it('exposes only current approved titles and opaque handles to an app with Arcadia access', () => {
  const context = recordContext({ ...defaultRecords(), notes: [decision, editing] })
  expect(context.arcadia).toStrictEqual([
    { id: 'decision', title: '녹음 결정' },
    { id: 'private-evidence-id', title: '비공개 재평가' }
  ])
  const { data } = projectContext({ ...context, sessions: [], files: [] }, ['arcadia'], 'area')
  expect(data.arcadia).toStrictEqual([
    { id: expect.stringMatching(/^[a-f0-9]{64}$/), title: '녹음 결정' },
    { id: expect.stringMatching(/^[a-f0-9]{64}$/), title: '비공개 재평가' }
  ])
})
