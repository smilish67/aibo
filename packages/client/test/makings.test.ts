import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { Makings, underWay } from '../src/makings.ts'

const place = { x: 40, y: 80, width: 400, height: 560 }
const letter = (over: object = {}) => ({
  id: 'job-1',
  title: '결제 인수인계',
  kind: 'document',
  state: 'working',
  since: '2026-12-25T00:00:00.000Z',
  turn: 'turn-1',
  mine: true,
  place,
  ...over
})
const making = (over?: object) => ({ type: 'making', making: letter(over) })
const laid = (from: number, text: string, sketch?: true, id = 'job-1') => ({
  ...{ type: 'laid', id, from, text },
  ...(sketch && { sketch })
})
const ask = (id = randomUUID()) => ({
  ...{ type: 'ask', id, kind: 'question', title: '누가 읽어요?', making: 'job-1' },
  options: [{ id: '1', label: '민수' }]
})

test('what is being made fills up piece by piece, and shows as the card once that is there', async () => {
  const all = new Makings()
  let told = 0
  const leave = all.watch(() => told++)
  assert.equal(
    all.hear({ type: 'turn', id: 'turn-1' }),
    undefined,
    'the talk itself is not its business'
  )
  assert.deepEqual(all.hear(making()), { id: 'job-1' })
  assert.equal(told, 1, 'that it begins is seen at once')
  assert.deepEqual(all.list()[0].place, place)

  all.hear(laid(0, '', true))
  all.hear(laid(0, '## 지금', true))
  all.hear(laid(5, ' 상황', true))
  assert.equal(told, 1, 'letters come together')
  await new Promise((done) => setTimeout(done, 120))
  assert.equal(told, 2)
  assert.deepEqual([all.list()[0].sketch, all.list()[0].text], ['## 지금 상황', ''])

  all.hear(laid(0, ''))
  all.hear(laid(0, '## 지금 상황\n\n결제는'))
  all.hear(making({ doing: '이슈 읽는 중' }))
  const [now] = all.list()
  assert.deepEqual(
    [now.sketch, now.text, now.doing],
    ['## 지금 상황', '## 지금 상황\n\n결제는', '이슈 읽는 중']
  )

  // It is written anew when the person has said something about it. Until the first words of that are
  // there, the ones before stay.
  all.hear(laid(0, ''))
  all.hear(making())
  assert.equal(all.list()[0].text, '## 지금 상황\n\n결제는')
  all.hear(laid(0, '정산은'))
  all.hear(making())
  assert.equal(all.list()[0].text, '정산은')

  // The card itself comes over another line, a moment later.
  all.hear(making({ place: undefined, card: 'job-1' }))
  const [there] = all.list()
  assert.deepEqual([there.card, there.place, there.text], ['job-1', place, '정산은'])
  assert.ok(underWay(there))
  all.hear(making({ place: undefined, card: 'job-1', state: 'done', news: true }))
  assert.ok(!underWay(all.list()[0]))
  assert.equal(all.list()[0].news, true)
  leave()
  all.forget('job-1')
  assert.deepEqual(all.list(), [])
  assert.equal(told, 7, 'who has left hears nothing more')
})

test('a question stays until it is answered, here or elsewhere, or the work is over', () => {
  const all = new Makings()
  all.hear(making())
  const [first, second] = [ask(), ask()]
  const { making: _, ...asked } = first
  assert.deepEqual(all.hear(first), { id: 'job-1', event: asked })
  all.hear(second)
  assert.deepEqual(
    all.list()[0].asks.map(({ id }) => id),
    [first.id, second.id]
  )
  all.hear({ type: 'answered', id: first.id, making: 'job-1' })
  assert.deepEqual(
    all.list()[0].asks.map(({ id }) => id),
    [second.id]
  )
  all.hear({ type: 'hand', on: true, title: '예약 화면', making: 'job-1' })
  assert.deepEqual(all.list()[0].hand, { title: '예약 화면', tabId: undefined })
  all.hear(making({ state: 'failed', news: true }))
  assert.deepEqual([all.list()[0].asks, all.list()[0].hand], [[], undefined])
})

test('what is over stays until the person was told how it went', () => {
  const all = new Makings()
  all.hear(making({ card: 'job-1' }))
  all.hear(making({ card: 'job-1', state: 'done', news: true }))
  assert.equal(all.list().length, 1)
  all.hear(making({ card: 'job-1', state: 'done' }))
  assert.deepEqual(all.list(), [], 'the card itself lies there')
  all.hear(making())
  all.hear(making({ state: 'stopped' }))
  assert.deepEqual(all.list(), [], 'they stopped it themselves')
  // Asked to change it a while later, it is under way again.
  assert.deepEqual(all.hear(making({ card: 'job-1' })), { id: 'job-1' })
  assert.ok(underWay(all.list()[0]))
})

test('after the line was down only what is told again is still there', () => {
  const all = new Makings()
  all.hear(making())
  all.hear(making({ id: 'job-2', title: '회고 보드', kind: 'view' }))
  all.link(true)
  assert.equal(all.list().length, 2)
  all.link(false)
  assert.equal(all.list().length, 2, 'what was seen last stays while the line is down')
  all.hear(making({ id: 'job-2', title: '회고 보드', kind: 'view' }))
  all.link(true)
  assert.deepEqual(
    all.list().map(({ id }) => id),
    ['job-2']
  )
})

test('a question that was answered while the line was down is not asked again', () => {
  const all = new Makings()
  all.hear(making())
  const still = ask()
  all.hear(ask())
  all.hear(still)
  all.hear({ type: 'hand', on: true, title: '예약 화면', making: 'job-1' })
  all.link(false)
  // What still stands is told again, right after the thing itself.
  all.hear(making())
  all.hear(still)
  all.link(true)
  const [there] = all.list()
  assert.deepEqual([there.asks.map(({ id }) => id), there.hand], [[still.id], undefined])
})

test('what does not make sense is not shown', () => {
  const all = new Makings()
  for (const over of [{ kind: 'song' }, { state: 'lost' }, { place: { x: 1 } }, { id: '' }])
    assert.throws(() => all.hear(making(over)))
  all.hear(laid(0, '아무 데도 없는 글', undefined, 'job-9'))
  assert.deepEqual(all.list(), [])
})
