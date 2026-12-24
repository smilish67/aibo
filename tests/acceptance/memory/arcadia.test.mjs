import test from 'node:test'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'
import { randomUUID } from 'node:crypto'
import { evidence, noted, quoteOf } from '../../../apps/core/src/arcadia/journal.ts'
import { encode } from '../../../apps/core/src/arcadia/note.ts'
import { memoryOf } from '../../../apps/core/src/arcadia/vault.ts'
import { standIn } from '../../../apps/core/test/stand-in-endpoint.ts'
import { fixture, button, client, register } from './fixture.mjs'

const words = [
  ['2026-12-18', '09:05', '보고서는 결론부터 써 줘'],
  ['2026-12-19', '14:20', '결론이 먼저 보이게 해 줘'],
  ['2026-12-21', '11:40', '이번에도 결론부터 부탁해']
]
const rule = '문서는 늘 결론부터 시작한다.'
const before = '결론은 문서 끝에 둔다.'

/** A journal, a night that changed a memory and the question it left. */
async function remembered(memory, project) {
  for (const [day, time, said] of words) {
    await memory.journal(day, `## ${time} ${project.name}\n${noted('asked', said)}`)
    await memory.journal(day, `## ${time} ${project.name}\n${noted('asked', '점심 뭐 먹지')}`)
  }
  const seen = words.map(([day, time, said]) => evidence({ day, time }, quoteOf(said)))
  const note = { title: '결론의 자리', kind: 'preference', body: before }
  await memory.save(note, project, { seen: seen.slice(0, 1) })
  const [old] = await memory.list()
  await memory.save(
    {
      ...note,
      body: '요약은 앞에 둔다. <b>굵게</b>',
      when: '긴 문서를 쓸 때'
    },
    project,
    { seen, skill: 'research' }
  )
  const [now] = await memory.list()
  await memory.saveDream({
    date: '2026-12-22',
    digest: '하나를 고쳤어요.',
    changes: [
      {
        op: 'save',
        title: '결론의 자리',
        because: seen[1] + '\n말이 바뀌었어요',
        before: old.body,
        after: now.body,
        was: encode(old)
      }
    ],
    question: {
      text: '늘 이렇게 할까요?',
      note: { title: '결론 먼저', kind: 'preference', body: rule, everywhere: true },
      was: before,
      seen,
      status: 'pending'
    }
  })
}

test('What was remembered overnight is asked about, explained, corrected and private', async (t) => {
  const { api, user, root, workspaceId, projectId, ctx, desktop, visitor } = await fixture(t)
  const memory = memoryOf(ctx, { user, workspaceId, role: 'owner' })
  await remembered(memory, { id: projectId, name: '인수 시험' })
  const vault = root + '/arcadia/vault'

  // A second member of the same server. What reaches their screen is kept.
  const other = await visitor()
  const member = client(other)
  const second = await register(member)
  await api(root + '/invites', 'POST', { userId: second.user.id, role: 'member' })
  const theirs = await other.newPage()
  await theirs.goto('/health')
  await theirs.evaluate((id) => {
    window.received = []
    window.socket = new WebSocket('ws://' + location.host + '/api/ws?workspaceId=' + id)
    window.socket.onmessage = (event) => window.received.push(JSON.parse(event.data).type)
  }, workspaceId)
  await theirs.waitForFunction(() => window.received.includes('ws:ready'))

  const { page } = await desktop()
  await page.getByTestId('nav-arcadia').click()
  const room = page.locator('.mr')
  const list = room.getByLabel('기억 목록')
  const card = room.getByRole('group', { name: '아침 질문' })
  await expect(card).toContainText(rule)
  await expect(card).toContainText('지금까지는' + before)

  // Why it asks: the newest moment first, and the answers stay where they were.
  const yes = button(card, '네, 늘 그렇게')
  const place = () =>
    yes.evaluate(
      (answer) =>
        answer.closest('.mr-question').getBoundingClientRect().bottom -
        answer.getBoundingClientRect().bottom
    )
  const where = await place()
  const why = button(card, '왜요?')
  await expect(why).toHaveAttribute('aria-expanded', 'false')
  await why.click()
  const moments = card.getByRole('list', { name: '본 것' }).getByRole('button')
  await expect(moments).toHaveText([/12월 21일.*이번에도/, /12월 19일.*먼저/, /12월 18일.*보고서/])
  assert.equal(await place(), where)

  // A press stands in the record of that day, at that very entry.
  await moments.nth(1).click()
  const record = room.getByRole('region', { name: '지난 기록' })
  const lit = record.locator('[data-lit]')
  await expect(lit).toContainText('결론이 먼저 보이게 해 줘')
  await expect(lit).toBeFocused()
  await expect(card).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(record).toHaveCount(0)
  await expect(why).toHaveAttribute('aria-expanded', 'true')
  await expect(moments.nth(1)).toBeFocused()

  await yes.click()
  await expect(card).toHaveCount(0)
  await expect(list.getByRole('button', { name: '결론 먼저' })).toBeVisible()

  // A memory says when it counts and what it rests on. Its words stay words.
  const row = list.getByRole('button', { name: '결론의 자리' })
  await row.click()
  const note = room.getByRole('region', { name: '결론의 자리' })
  await expect(note).toBeFocused()
  await expect(note.locator('.mr-chips span')).toHaveText(['긴 문서를 쓸 때', '조사'])
  await expect(note).toContainText('<b>굵게</b>')
  await note.getByRole('list', { name: '본 것' }).getByRole('button').first().click()
  await expect(lit).toContainText('이번에도 결론부터 부탁해')
  await button(record, '뒤로').click()
  await expect(note).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(note).toHaveCount(0)
  await expect(row).toBeFocused()
  await expect(room).toBeVisible()

  // The night unfolds where it is: why, and the difference one below the other.
  await room.getByRole('button', { name: /밤사이/ }).click()
  const night = room.getByRole('region', { name: '밤사이 정리한 것' })
  const change = night.getByRole('button', { name: '결론의 자리' })
  await expect(change).toHaveAttribute('aria-expanded', 'false')
  await change.click()
  await expect(night).toContainText('말이 바뀌었어요')
  await expect(night.getByRole('term')).toHaveText(['전에는', '지금은'])
  await expect(night.getByRole('definition')).toHaveText([before, /요약은 앞에 둔다/])
  await expect(night.getByRole('list', { name: '본 것' })).toContainText('결론이 먼저 보이게')
  await button(night, '기억 열기').click()
  await expect(note).toBeVisible()

  // Wrong after all: forgotten at once, and taken back.
  await button(note, '잊기').click()
  await expect(row).toHaveCount(0)
  await button(page, '실행 취소').click()
  await expect(row).toBeVisible()

  await room.getByRole('button', { name: /밤사이/ }).click()
  await button(night, '되돌리기').click()
  await expect
    .poll(async () => (await memory.list()).find((m) => m.title === '결론의 자리').body)
    .toBe(before)

  // Until when the model has nothing left, where the nights are.
  await page.route('**' + vault, async (route) => {
    const response = await route.fetch()
    const json = { ...(await response.json()), resting: '2036-01-02T03:00:00.000Z' }
    await route.fulfill({ response, json })
  })
  await page.reload()
  await page.getByTestId('nav-arcadia').click()
  await room.getByRole('button', { name: /밤사이/ }).click()
  await expect(night).toContainText('1월 2일')
  await expect(night).toContainText('알아서 이어서 정리해요')

  // A night without a question stays silent, one with a question is told once.
  const toast = page.getByText('아르카디아에 밤사이 생긴 질문이 있어요.')
  async function nightEnds() {
    const asked = page.waitForResponse((r) => r.url().endsWith('/vault/question'))
    await api(vault + '/dream', 'POST', {})
    await asked
  }
  await nightEnds()
  await expect(toast).toHaveCount(0)
  await memory.saveDream({
    date: '2026-12-23',
    digest: '하나를 물어봐요.',
    changes: [],
    question: {
      text: '늘 이렇게 할까요?',
      note: { title: '표로 비교', kind: 'preference', body: '비교는 표로 한다.', everywhere: true },
      status: 'pending'
    }
  })
  await nightEnds()
  await expect(toast).toBeVisible()
  await toast.getByRole('button').click()
  await nightEnds()
  await expect(toast).toHaveCount(0)

  // Answered on another device, it is gone here as soon as one comes back.
  await expect(card).toHaveCount(0)
  await room.getByRole('button', { name: '닫기' }).click()
  await expect(card).toBeVisible()
  await api(vault + '/question', 'POST', { date: '2026-12-23', decision: 'dismiss' })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(card).toHaveCount(0)

  // Nothing of it reaches the colleague, who has a memory of their own.
  const seen = await member(vault)
  assert.deepEqual([seen.memories, seen.dreams, seen.days], [[], [], []])
  assert.deepEqual(await member(vault + '/question'), {})
  assert.deepEqual(await member(vault + '/day/2026-12-19'), { text: '' })
  await member(vault + '/question', 'POST', { date: '2026-12-23', decision: 'accept' }, 409)
  await member(vault + '/note', 'PUT', { title: '결론 먼저', body: '남의 것' }, 404)
  await member(vault + '/archive', 'POST', { title: '결론 먼저' }, 404)
  await theirs.evaluate(() => window.socket.send(JSON.stringify({ type: 'ws:ping' })))
  await theirs.waitForFunction(() => window.received.includes('ws:pong'))
  assert.ok(!(await theirs.evaluate(() => window.received)).includes('arcadia:question'))
  await memoryOf(ctx, { user: second.user, workspaceId }).save({
    title: '내 것',
    kind: 'fact',
    body: '내 기억이다.',
    everywhere: true
  })
  assert.deepEqual(
    (await member(vault)).memories.map((m) => m.title),
    ['내 것']
  )
  assert.ok(!(await api(vault)).memories.some((m) => m.title === '내 것'))
})

test('A password said to Aibo stands in no record of a day', async (t) => {
  await standIn(t)
  const { api, user, root, workspaceId, project, projectId, ctx, day } = await fixture(t)
  const memory = memoryOf(ctx, { user, workspaceId, role: 'owner' })
  const say = (prompt) =>
    api(project + '/instructions', 'POST', { id: randomUUID(), projectId, blockIds: [], prompt })
  // A sentence about passwords is an ordinary sentence. The value of one is not.
  await say('비밀번호 안내 문구를 다듬어 줘')
  await say('비밀번호: Pine!978')
  await expect.poll(async () => (await memory.history({ from: day })).length).toBeGreaterThan(0)
  const { text } = await api(root + '/arcadia/vault/day/' + day)
  assert.match(text, /안내 문구를 다듬어 줘/)
  assert.doesNotMatch(text, /Pine!978/)
})

test('An empty Arcadia says that it fills up by itself and offers nothing that does nothing', async (t) => {
  const { desktop } = await fixture(t)
  const { page } = await desktop()
  await page.getByTestId('nav-arcadia').click()
  const room = page.locator('.mr')
  await expect(room.getByText('함께 일하면 여기에 쌓여요')).toBeVisible()
  await expect(room).toContainText('매일 밤, 다음 날에도 알아 둘 것을 아이보가 골라 남겨요.')
  await expect(room.getByRole('searchbox')).toHaveCount(0)
  await expect(room.locator('button:disabled')).toHaveCount(0)
  await expect(room.locator('.d-void button')).toHaveCount(0)
  await room.getByRole('button', { name: /밤사이/ }).click()
  await expect(room.getByRole('region', { name: '밤사이 정리한 것' })).toBeVisible()
  await expect(room.locator('button:disabled')).toHaveCount(0)
})
