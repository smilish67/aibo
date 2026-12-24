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
  const restore = await fakeAgent(root, 'agy', 'codex')
  t.after(async () => {
    restore()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const modules = [installWork, installCharacters, installDesk, installDesktop, installAssistant]
  const { owner, base, project, p, ctx } = await live(t, modules)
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

  await t.test('called in a channel, it says there what came of it once everything is in', async () => {
    const { id: room } = await owner.api(base + '/channels', 'POST', { name: '도구', projectId: p })
    const path = base + '/channels/' + room + '/messages'
    const called = async (...steps: [string, unknown][]) => {
      const contentMd = '@아이보 ' + JSON.stringify(steps)
      const { id } = await owner.api(path, 'POST', { clientMsgId: randomUUID(), contentMd })
      return until(async () => (await owner.api(path + '?parentMessageId=' + id))[0])
    }
    const looked = await called(['research', two('망치', '톱')], ['say', '알아보고 올게요.'])
    assert.equal(looked.contentMd, '다 봤어요.')
    const card = (await cards()).find((c) => map(c)?.branches[0].title === '망치')!
    assert.equal(map(card).state, 'done')
    // Who ends with a step is asked for a last word.
    assert.equal((await called(['quiet', ['find', { words: '망치' }]])).contentMd, '다 했어요.')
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

  await t.test('what a researcher wrote stays whole and goes into the page as it is', async () => {
    const line = (id: string) => ({
      question: '요금 모으기',
      directions: [{ title: id, look_for: 'x' }]
    })
    const page = '이렇게 달라요.\n\n{{b1: 요금 비교}}\n\n그래서 첫째예요. 본문 속 {{b1}}은 그대로예요.'
    const said = await ask(
      ['research', line('표')],
      ['conclude', '{{b1: 없는 제목}}'],
      ['conclude', page],
      ['conclude', page]
    )
    const [, wrong, long, right] = said
      .split('\n')
      .filter((row) => row.startsWith('{'))
      .map((row) => JSON.parse(row))
    // What is laid in has to be read as well.
    assert.match(long.message, /takes about 4 minutes to read/)
    assert.match(wrong.message, /b1 has “요금 비교”, “남은 것”/)
    assert.equal(right.status, 'result', right.message)
    const card = (await cards()).find((c) => map(c)?.branches[0].title === '표')!
    const [branch] = map(card).branches
    // Longer than any summary would be, up to the last row and beyond.
    assert.ok(branch.found!.length > 2400)
    assert.match(branch.found!, /\| 서비스 200 \| 200달러 \|[\s\S]*## 남은 것\n\n없어요\.$/)
    const written = String(card.payload.text)
    assert.match(written, /^이렇게 달라요/)
    assert.match(written, /서비스 200[^\n]*200달러/)
    assert.match(written, /본문 속 \{\{b1\}\}은 그대로예요/)
    assert.doesNotMatch(written, /표로 정리했어요|남은 것/)

    // The page names its branches, and one of them is read whole.
    const read = async (thing: string) => ask(['read', { things: [thing] }])
    const { title } = card.payload as { title: string }
    const whole = await read(card.id)
    assert.match(whole, /Not part of the text: this page rests on research.*\/b1\\nb1 표/)
    for (const name of [card.id + '/b1', title + '/b1']) {
      const branch = await read(name)
      assert.match(branch, /표로 정리했어요.*## 요금 비교.*## 남은 것/)
      assert.doesNotMatch(branch, /이렇게 달라요/)
    }
    assert.match(await read(card.id + '/b9'), /nothing called that/)
  })

  await t.test('another model looks into it when somebody wants that, or nothing is begun', async () => {
    const before = (await cards()).length
    const who = (question: string, more: object) =>
      ask(
        ['research', { question, directions: [{ title: '누구', look_for: 'x' }], ...more }],
        ['conclude', '알아봤어요.']
      )
    const by = async (question: string) =>
      map((await cards()).find((c) => c.payload.title === question)!).branches[0].found
    assert.match(await who('하나', {}), /"status":"result"/)
    assert.equal(await by('하나'), '저는 gemini-helium-high이에요.')
    assert.match(await who('둘', { model: 'neon high' }), /"researchers":"AGY, Gemini Neon \(High\)"/)
    assert.equal(await by('둘'), '저는 gemini-4-neon-high이에요.')
    assert.match(await who('셋', { model: 'gemini-4-neon-low' }), /"status":"result"/)
    assert.equal(await by('셋'), '저는 gemini-4-neon-low이에요.')
    const asked = async (more: object) => {
      const [row] = (
        await ask([
          'research',
          { question: '넷', directions: [{ title: '누구', look_for: 'x' }], ...more }
        ])
      ).split('\n')
      return JSON.parse(row) as { status: string; message: string }
    }
    const several = await asked({ model: 'Neon' })
    assert.equal(several.status, 'refused')
    assert.match(several.message, /AGY: Gemini Neon \(High\), Gemini Neon \(Low\)\. Say which/)
    assert.match((await asked({ model: 'opus' })).message, /no model called “opus” here\. AGY: .*Helium/)
    // Only what was begun stands on the canvas.
    assert.equal((await cards()).length, before + 3)
    // Another agent looks into it as well, by its own name or by that of its model.
    assert.match(await who('다섯', { agent: 'codex' }), /"researchers":"Codex"/)
    assert.equal(await by('다섯'), '저는 gpt-stand-in이에요.')
    assert.match(await who('여섯', { model: 'stand-in' }), /"researchers":"Codex, Stand-in"/)
    assert.match((await asked({ agent: 'codex', model: 'helium' })).message, /Codex: Stand-in\.$/)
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
