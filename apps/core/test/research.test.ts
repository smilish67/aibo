import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { BoardCard } from '@aibo/protocol'
import { installAssistant } from '../src/assistant/index.ts'
import type { ResearchMap } from '../src/assistant/research.ts'
import { installCharacters } from '../src/characters/index.ts'
import { below } from '../src/desk/board.ts'
import { haltMaps } from '../src/desk/documents.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { sql } from '../db/connect.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

const two = (a: string, b: string) => ({
  question: '어느 쪽이 나을까',
  directions: [
    { title: a, look_for: '가격' },
    { title: b, look_for: '가격' }
  ]
})
test('research', { skip: process.platform === 'win32', timeout: 90000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aibo-research-'))
  const restore = await fakeAgent(root)
  t.after(async () => {
    restore()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const modules = [installWork, installCharacters, installDesk, installDesktop, installAssistant]
  const { owner, project, p, ctx } = await live(t, modules)
  const ask = async (...steps: [string, unknown][]) =>
    (
      await owner.api(project + '/instructions', 'POST', {
        id: randomUUID(),
        projectId: p,
        blockIds: [],
        prompt: JSON.stringify(steps)
      })
    ).text as string
  const cards = async () => (await owner.api(project + '/board')) as BoardCard[]
  const map = (card: BoardCard) => card.payload.map as ResearchMap
  const until = async <T>(find: () => Promise<T | undefined | false>): Promise<T> => {
    for (let i = 0; i < 100; i++) {
      const value = await find()
      if (value) return value
      await new Promise((r) => setTimeout(r, 100))
    }
    throw Error('never happened')
  }

  await t.test('looks in every direction at once and folds into one page', async () => {
    const work = ask(['research', two('가', '나')], ['gather', 0], ['say', '가를 추천해요.'])
    const growing = await until(async () => {
      const [card] = await cards()
      return card && map(card) && card
    })
    assert.equal(map(growing).state, 'looking')
    assert.equal(map(growing).branches.length, 2)
    assert.match(await work, /가를 추천해요/)
    const [card, ...rest] = await cards()
    assert.equal(rest.length, 0)
    const done = map(card)
    assert.equal(done.state, 'done')
    assert.deepEqual(
      done.branches.map((b) => [b.state, b.kept, b.why]),
      [
        ['found', true, '빠르다'],
        ['found', false, '비싸다']
      ]
    )
    // What it thought and searched stays, and nobody let it run a command.
    assert.deepEqual(
      done.branches[0].way.map((w) => [w.kind, w.label]),
      [
        ['note', '가부터 볼게요.'],
        ['search', '가 가격']
      ]
    )
    assert.match(done.branches[0].found!, /deny/)
    assert.match(String(card.payload.text), /추천/)
    // However often it looked, the conversation shows watching them once.
    const talk = JSON.stringify(await owner.api(project + '/conversation'))
    assert.equal(talk.match(/조사 지켜보기/g)?.length, 1)
  })

  await t.test('goes on with the same map, under a branch', async () => {
    await ask(
      [
        'research',
        {
          question: '더 깊이',
          directions: [{ title: '세부', look_for: 'x' }],
          continue: '어느 쪽이 나을까',
          under: 'b1'
        }
      ],
      ['gather', 0]
    )
    const all = await cards()
    assert.equal(all.length, 1)
    assert.deepEqual(
      map(all[0]).branches.map((b) => [b.id, b.parent]),
      [
        ['b1', undefined],
        ['b2', undefined],
        ['b3', 'b1']
      ]
    )
  })

  await t.test('the user can talk meanwhile and the last request writes it up', async () => {
    const first = ask(['research', two('느린 가', '고장')], ['say', '보고 있을게요.'])
    const growing = await until(async () => (await cards()).find((c) => map(c)?.state === 'looking'))
    await new Promise((r) => setTimeout(r, 600))
    // What comes meanwhile stands where neither the whole map nor its page will be.
    const note = await owner.api(project + '/documents', 'POST', { title: '메모' })
    const other = (await cards()).find((c) => c.id === note.id)!
    const apart = (a: BoardCard, height: number) =>
      other.x >= a.x + a.width! ||
      other.x + (other.width ?? 300) <= a.x ||
      other.y >= a.y + height ||
      other.y + (other.height ?? 176) <= a.y
    assert.ok(apart(growing, 76 + 2 * 210), JSON.stringify([growing.x, growing.y, other.x, other.y]))
    const second = ask(['say', '네, 듣고 있어요.'])
    assert.match(await first, /보고 있을게요/)
    const answer = await second
    assert.match(answer, /듣고 있어요[\s\S]*다 봤어요/)
    const card = (await cards()).find((c) => map(c)?.branches[0].title === '느린 가')!
    assert.deepEqual(
      map(card).branches.map((b) => b.state),
      ['found', 'failed']
    )
    assert.equal(map(card).state, 'done')
    assert.ok(apart(card, card.height!))
  })

  await t.test('a page covers nothing that stands below it', () => {
    const page = { x: 32, y: 36, width: 600, height: 652 }
    const rows = [
      page,
      { x: 640, y: 300, width: 400, height: 200 },
      { x: 500, y: 484, width: 400, height: 200 },
      { x: 32, y: 900, width: null, height: null }
    ]
    assert.equal(below(rows, page), 484 - 36 - 16)
    assert.equal(below(rows.slice(0, 2), page), Infinity)
  })

  await t.test('stopping keeps what was found', async () => {
    const before = (await cards()).length
    const work = ask(['research', two('느린 나', '느린 다')], ['say', '볼게요.'])
    await until(async () =>
      (await cards()).some(
        (c) => map(c)?.branches.every((b) => b.way.length > 1) && map(c).state === 'looking'
      )
    )
    await owner.api(project + '/companion', 'POST', { action: 'stop' })
    await work
    const all = await cards()
    assert.equal(all.length, before + 1)
    const card = all.find((c) => map(c)?.branches[0].title === '느린 나')!
    assert.equal(map(card).state, 'stopped')
    assert.deepEqual(new Set(map(card).branches.map((b) => b.state)), new Set(['stopped']))
  })

  await t.test('a map that was growing when the app closed no longer pretends to', async () => {
    const card = (await cards())[0]
    const payload = structuredClone(card.payload) as { map: ResearchMap }
    payload.map.state = 'looking'
    payload.map.branches[0].state = 'looking'
    await ctx.db.rows(
      sql`UPDATE board_cards SET payload_json=${JSON.stringify(payload)} WHERE id=${card.id}`
    )
    await haltMaps(ctx)
    const now = map((await cards()).find((c) => c.id === card.id)!)
    assert.deepEqual(
      [now.state, now.branches[0].state, now.branches[1].state],
      ['stopped', 'stopped', 'found']
    )
  })
})
