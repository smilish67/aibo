import { expect, it } from 'vitest'
import { approvedKnowledge, knowledgeText, sentEdition } from './model'
import { availableNotes } from './standards'
import {
  defaultRecords,
  defaultChannels,
  recordContext,
  parseRecords,
  promoteDraft
} from '../records/model'
import { noteMarkdown } from '../records/note-markdown'

it('keeps direct evidence in its edition without including the original in chat or Markdown', () => {
  const directReply = { request: '개인 예산을 물어본 요청', quote: '계약 초안 비공개\n별도 연락처' }
  const draft = {
    title: '견적 비교',
    body: `${directReply.quote}\n견적 세 개를 비교했다.`,
    citation: `${directReply.request}\n검토한 견적표`,
    directReply
  }
  const note = promoteDraft({ id: 'quote', versions: [], draft }, 49)
  const restored = parseRecords({ ...defaultRecords(), notes: [note] })?.notes
  expect(restored?.[0].versions[0].directReply).toEqual(directReply)
  const [entry] = approvedKnowledge(restored ?? [])
  expect(entry).toMatchObject({
    title: '견적 비교',
    body: '견적 세 개를 비교했다.',
    citation: '검토한 견적표',
    omitted: true
  })
  for (const serialized of [
    JSON.stringify(entry),
    knowledgeText([note], [entry.key]),
    noteMarkdown([note], note.id, 1)?.text
  ]) {
    expect(serialized).toContain('견적 세 개를 비교했다.')
    expect(serialized).not.toMatch(/개인 예산|계약 초안|별도 연락처/u)
  }
  const updated = {
    ...note,
    versions: [{ ...note.versions[0], directReply: { ...directReply, quote: '바뀐 답변' } }]
  }
  expect(sentEdition([updated], entry.key)).toBeUndefined()
})

it('keeps unedited replies local and never suggests a colleague name as an app label', () => {
  const directReply = {
    request: '개인 요청',
    quote: '수신한 문장',
    attribution: '유나 · 이전 모델',
    label: '유나의 답변'
  }
  const draft = {
    title: directReply.label,
    body: directReply.quote,
    citation: directReply.attribution,
    directReply
  }
  const note = promoteDraft({ id: 'private', draft, versions: [] }, 49)
  expect(note.versions[0].directReply).toEqual(directReply)
  expect(availableNotes([note], defaultChannels())).toEqual([])
  expect(recordContext({ ...defaultRecords(), notes: [note] }).arcadia).toEqual([])
  const [entry] = approvedKnowledge([note])
  expect(entry).toMatchObject({ title: '', body: '', citation: '', omitted: true })
  expect(JSON.stringify(noteMarkdown([note], note.id, 1))).not.toMatch(
    /유나|이전 모델|개인 요청|수신한 문장/u
  )
})

it.each(['비공개 답변', '비공개\u2028답변', '인용 · 비공개  답변', '비공개\u202e답변'])(
  'drops a copied original in a field (%s)',
  (body) => {
    const directReply = { request: '내 첫 질문', quote: '비공개 답변' }
    const draft = { title: '다른 제목', body, citation: '새 근거', directReply }
    const note = promoteDraft({ id: 'private', draft, versions: [] }, 49)
    expect(approvedKnowledge([note])[0].body).toEqual('')
  }
)
