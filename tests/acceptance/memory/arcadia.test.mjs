import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runDreaming } from '../../../apps/core/src/arcadia/memory.ts'
import { fixture, button, client, register, submitted } from './fixture.mjs'

const preference = '앞으로 한국어로 답변해 줘'
const second = '항상 문장을 짧게 써 줘'
const sensitive = '앞으로 비밀번호 안내 문구는 보관하지 마'

// Join as another real member. A pong after publication is an ordering barrier
// for checking that no private question or reply reached this connection.
async function observer(context, api, root) {
  const member = client(context)
  await member(root + '/arcadia/index', 'GET', undefined, 401)
  const { user } = await register(member)
  await member(root + '/arcadia/notes', 'GET', undefined, 403)
  await api(root + '/invites', 'POST', { userId: user.id, role: 'member' })
  const page = await context.newPage()
  await page.goto('/health')
  await page.evaluate((workspaceId) => {
    window.received = []
    window.observer = new WebSocket('ws://' + location.host + '/api/ws?workspaceId=' + workspaceId)
    window.observer.onmessage = (event) => window.received.push(JSON.parse(event.data).type)
  }, root.split('/').at(-1))
  await page.waitForFunction(() => window.received.includes('ws:ready'))
  return {
    member,
    async check() {
      await page.evaluate(() => window.observer.send(JSON.stringify({ type: 'ws:ping' })))
      await page.waitForFunction(() => window.received.includes('ws:pong'))
      const types = await page.evaluate(() => window.received)
      assert.ok(!types.includes('arcadia:question') && !types.includes('aibo:reply'))
    }
  }
}

async function privateRoom(home, base, api, member) {
  const room = join(home, 'wiki', 'review')
  await mkdir(room, { recursive: true })
  const content = '문서방에서만 읽는 메모'
  await writeFile(join(room, 'sample.md'), content, { mode: 0o400 })
  const path = base + '/wiki/review'
  await api(path + '/sample', 'GET', undefined, 404)
  await api(path, 'PUT', { enabled: true })
  assert.equal((await api(path + '/sample')).contentMd, content)
  await member(path + '/sample', 'GET', undefined, 404)
  assert.equal((await api(base + '/index')).contentMd, '')
}

async function originals(home, day) {
  const dir = join(home, 'transcripts', day)
  const ids = new Map()
  const files = await readdir(dir)
  assert.equal(files.length, 5)
  for (const file of files) {
    const text = await readFile(join(dir, file), 'utf8')
    assert.ok(!text.includes(sensitive))
    const lines = text.trimEnd().split('\n')
    const [user, reply] = lines.map((line) => JSON.parse(line))
    assert.equal(user.role, 'user')
    assert.equal(reply.role, 'assistant')
    assert.ok(reply.text)
    ids.set(
      createHash('sha256')
        .update(lines[0] + '\n')
        .digest('hex'),
      user.text
    )
  }
  assert.ok([...ids.values()].includes('[민감한 내용 제외]'))
  return ids
}

test('T6.1 · 실제 대화 → 단일 야간 검증 → 모바일 저장 및 건너뛰기 → 개인 규칙', async (t) => {
  const { api, root, project, projectId, home, day, at, ctx, desktop, mobile, visitor } =
    await fixture(t)
  const base = root + '/arcadia'
  const questions = base + '/questions'
  const index = () => readFile(join(home, '_index.md'), 'utf8')
  const { page } = await desktop()
  const { member, check } = await observer(await visitor(), api, root)
  await privateRoom(home, base, api, member)
  const { page: phone, ws } = await mobile()
  await button(phone, '오늘 · 주간 브리핑').tap()
  const sheet = phone.getByRole('dialog', { name: '오늘 · 주간 브리핑' })
  const card = sheet.getByRole('article').filter({ hasText: '아르카디아 · 아침 질문' })
  await sheet.waitFor()
  const initial = (await api(base + '/index')).contentMd
  assert.equal(initial, '')
  const input = page.getByLabel('아이보에게 질문')
  async function ask(text) {
    await input.fill(text)
    const result = await submitted(page, project + '/instructions', () => input.press('Enter'))
    assert.ok(result.text)
  }
  for (const text of [preference, preference, second, second, sensitive]) await ask(text)
  const ids = await originals(home, day)
  const notes = await api(base + '/notes')
  assert.equal(notes.length, 4)
  for (const n of notes) {
    assert.equal(n.status, 'candidate')
    assert.equal(n.projectId, projectId)
    assert.equal(ids.get(n.sourceTranscriptId), n.contentMd)
  }
  assert.equal((await readdir(join(home, 'notes', projectId))).length, 4)
  assert.equal(await index(), initial)
  assert.equal(await runDreaming(ctx, at('02:59')), false)
  assert.deepEqual(await api(questions), [])
  assert.equal(await card.count(), 0)

  const night = at('03:00')
  const [event, ...claims] = await Promise.all([
    ws.waitForEvent('framereceived', (f) => JSON.parse(f.payload).type === 'arcadia:question'),
    runDreaming(ctx, night),
    runDreaming(ctx, night)
  ])
  assert.equal(claims.filter(Boolean).length, 1)
  const pending = await api(questions)
  assert.equal(pending.length, 1)
  const [q] = pending
  assert.equal(q.id, JSON.parse(event.payload).questionId)
  assert.equal(q.status, 'pending')
  assert.equal(q.shownDate, day)
  assert.equal(q.proposedRuleMd, preference)
  assert.equal(new Set(q.evidenceTranscriptIds).size, 2)
  for (const id of q.evidenceTranscriptIds) assert.equal(ids.get(id), preference)
  await card.getByText(preference, { exact: true }).waitFor()
  assert.equal(await card.count(), 1)
  await check()
  assert.deepEqual(await member(base + '/notes'), [])
  assert.deepEqual(await member(questions), [])
  const decision = questions + '/' + q.id
  await member(decision, 'POST', { decision: 'accept' }, 404)
  assert.equal(await index(), initial)
  await page.getByTitle('아르카디아', { exact: true }).click()
  await page.getByText('저장된 규칙이 없습니다.', { exact: true }).waitFor()
  await button(page, '규칙으로 저장').waitFor()
  const accepted = await submitted(phone, decision, () => button(card, '규칙으로 저장').tap())
  assert.equal(accepted.status, 'accepted')
  await card.waitFor({ state: 'hidden' })
  const saved = await index()
  assert.equal(saved, '- [프로젝트 ' + projectId + '] ' + preference)
  await page.locator('.d-global').getByTitle('새로고침', { exact: true }).click()
  await page.getByText('인수 시험 · ' + preference, { exact: true }).waitFor()
  await page.getByText('새 질문이 없습니다.', { exact: true }).waitFor()
  assert.equal((await api(base + '/index')).contentMd, saved)
  assert.equal((await member(base + '/index')).contentMd, '')
  await api(decision, 'POST', { decision: 'accept' }, 409)
  assert.equal(await runDreaming(ctx, night), false)
  assert.equal((await api(questions)).length, 1)

  night.setUTCDate(night.getUTCDate() + 1)
  await phone.clock.setFixedTime(night)
  assert.equal(await runDreaming(ctx, night), true)
  await card.getByText(second, { exact: true }).waitFor()
  const [next] = await api(questions)
  assert.notEqual(next.shownDate, day)
  const dismissed = await submitted(phone, questions + '/' + next.id, () =>
    button(card, '건너뛰기').tap()
  )
  assert.equal(dismissed.status, 'dismissed')
  await card.waitFor({ state: 'hidden' })
  assert.equal(await index(), saved)
  assert.deepEqual(await originals(home, day), ids)

  // A superseding preference invalidates the prior evidence. The next live
  // turn must refresh context without an intervening GET /index or nightly job.
  await ask('정정: 앞으로 영어로 답변해 줘')
  await ask('남은 이슈 알려 줘')
  assert.equal(await index(), '')
  assert.equal((await api(base + '/notes')).length, 5)
})
