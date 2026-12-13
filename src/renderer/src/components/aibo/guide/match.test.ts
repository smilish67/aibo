import { expect, it } from 'vitest'
import { rankDestinations, type GuideEntry } from './match'

const peers: GuideEntry[] = [
  { key: 'guide', name: '크리스', project: 'Studio', area: '제작', instructions: '대화와 일정' },
  {
    key: 'subtitles',
    name: '하루',
    project: 'Studio',
    area: '영상',
    instructions: '자막 누락과 지연을 검토해 줘.'
  },
  {
    key: 'voice',
    name: '유나',
    project: 'Studio',
    area: '오디오 검수',
    instructions: '녹음의 음질과 발음을 확인해 줘.'
  },
  {
    key: 'editor',
    name: 'Yuna',
    project: 'News',
    area: 'Copy',
    instructions: 'Proofread the article.'
  }
]

function explicit(text: string, entries = peers) {
  return rankDestinations(text, entries)
    .filter((row) => row.explicit)
    .map((row) => row.key)
}

it('distinguishes the recipient from the guide and handles literal, normalized names', () => {
  expect(explicit('크리스, 이번 편 자막은 하루한테 맡겨 줘.')).toEqual(['subtitles'])
  expect(explicit('@하루')).toEqual(['subtitles'])
  expect(explicit('하루에게 부탁해')).toEqual(['subtitles'])
  expect(explicit('유나에게')).toEqual(['voice'])
  expect(explicit('Have Yuna review')).toEqual(['editor'])
  expect(explicit('＠ＹＵＮＡ')).toEqual(['editor'])
  expect(explicit('@하루 자막 검토해 줘')).toEqual(['subtitles'])
  expect(explicit('유나님께 발음 검수 부탁드립니다')).toEqual(['voice'])
  expect(explicit('@QA+ (A)', [{ ...peers[0], name: 'QA+ (A)' }])).toEqual(['guide'])
})

it('requires full project or area evidence to distinguish names, independent of order and role overlap', () => {
  const alternate = {
    ...peers[1],
    key: 'sound',
    project: 'Radio',
    area: '효과음',
    instructions: '배경 음악'
  }
  for (const entries of [
    [alternate, ...peers],
    [...peers, alternate]
  ]) {
    expect(explicit('자막은 하루에게 맡겨 줘', entries)).toEqual([])
    expect(explicit('Radio 프로젝트의 하루에게 부탁해', entries)).toEqual(['sound'])
    expect(explicit('영상에서 하루에게 부탁해', entries)).toEqual(['subtitles'])
    expect(explicit('Radio와 Studio의 하루에게 부탁해', entries)).toEqual([])
    expect(explicit('Radio와 Studio 영상 영역의 하루에게 부탁해', entries)).toEqual([])
    expect(explicit('Radio @하루', entries)).toEqual(['sound'])
    expect(rankDestinations('@하루', entries).filter((row) => row.suggested)).toHaveLength(2)
  }
})

it.each([
  '하루',
  '하루에게 보낸 파일',
  '하루 담당자 검색',
  '유나에게 부탁할까?',
  '“하루에게 맡겨 줘”',
  '하루 말고 유나에게 맡겨 줘',
  '유나에게 맡기지 마',
  '@하루 이거 하지 마세요',
  '@하루의 이력',
  '@하루가 잘했어',
  '@새동료 유나에게 맡겨줘',
  '크리스, 이번 편 자막은 새동료한테 맡겨 줘',
  '@하루 새동료한테 부탁해',
  '하루, 그리고 유나에게 맡겨 줘',
  '하루님과 유나에게 맡겨 줘',
  'Have Yuna review and someone else edit',
  'Do not have Yuna review',
  '하루와 유나에게 부탁해',
  '하루, 유나에게 부탁해',
  '@하루 @유나',
  '유나한테 부탁하고 하루한테도 부탁해',
  '하루한테 맡겨 줘. 유나한테도 부탁해'
])('keeps queries, indirect references and unsafe assignments in review for %s', (text) => {
  expect(explicit(text)).toEqual([])
})

it('ignores substrings, email addresses and punctuation inside identifiers', () => {
  for (const input of [
    '하루살이',
    '하루코에게 부탁해',
    'YUNALAB',
    'one@yuna.org',
    '@yuna-lab',
    '자막판정'
  ]) {
    expect(
      rankDestinations(input, peers).every((row) => row.reason === 'other' && !row.suggested)
    ).toBe(true)
  }
})

it('ranks only local label and role terms for review, retaining unmatched entries and ties', () => {
  expect(rankDestinations('오디오 검수에서 발음을 확인해 줘', peers)[0]).toEqual({
    key: 'voice',
    reason: 'area',
    suggested: true,
    explicit: false
  })
  expect(rankDestinations('자막은 누락 없이', peers)[0]).toEqual({
    key: 'subtitles',
    reason: 'role',
    suggested: true,
    explicit: false
  })
  expect(rankDestinations(' ', peers)).toEqual(
    peers.map(({ key }) => ({
      key,
      reason: 'other',
      suggested: false,
      explicit: false
    }))
  )
  expect(rankDestinations('다른 요청', [])).toEqual([])
})
