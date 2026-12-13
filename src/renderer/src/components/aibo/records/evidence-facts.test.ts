import { expect, it } from 'vitest'
import { evidenceFacts } from './evidence-facts'

it('compares a single changed quantity with its reply while ignoring stamps, file names and equivalent units', () => {
  const prior = [
    '영상 최대 7초',
    '2026. 12. 13. 오후 3:44  민아 · 회의 14:30 [테스트 5초.mp4]',
    '예산 20만 원',
    '마감 2026-12-23',
    '할인 10%'
  ].join('\n')
  expect(
    evidenceFacts(prior, [
      '회의 오후 2시 30분',
      '예산 200,000원',
      '마감 2026년 12월 23일',
      '할인 10.0퍼센트'
    ])
  ).toEqual([])
  expect(
    evidenceFacts(prior, [
      '확인',
      '최대 5초로 변경',
      '회의 15:00으로 변경',
      '예산 25만원으로 정정',
      '마감 2026-12-24',
      '할인 15%'
    ])
  ).toEqual([
    { before: '7초', after: '5초', reply: 1 },
    { before: '14:30', after: '15:00', reply: 2 },
    { before: '20만 원', after: '25만원', reply: 3 },
    { before: '2026-12-23', after: '2026-12-24', reply: 4 },
    { before: '10%', after: '15%', reply: 5 }
  ])
})

it('leaves unrelated subjects, negated changes and conflicting values to human review', () => {
  expect(
    evidenceFacts('영상 7초\n회의 14:30\n예산 20만원', [
      '오디오 5초',
      '회의 16:00으로 변경하지 않음',
      '예산 25만원',
      '예산 30만원'
    ])
  ).toEqual([])
})
