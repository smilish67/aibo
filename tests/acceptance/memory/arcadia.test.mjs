import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sql } from '../../../apps/core/db/connect.ts'
import { runDreaming } from '../../../apps/core/src/arcadia/memory.ts'
import { fixture, button, client, register, submitted } from './fixture.mjs'

const preference = '앞으로 한국어로 답변해 줘'
const second = '항상 문장을 짧게 써 줘'
const ordinary = '앞으로 비밀번호 안내 문구는 보관하지 마'
const sensitive = '비밀번호: Pine!978'
const answers = [
  '한국어로 답할게요.',
  '이번에도 한국어로 이야기할게요.',
  '문장을 짧게 쓸게요.',
  '짧게 답할게요.',
  '안내 문구는 보관하지 않을게요.',
  '민감한 내용은 제외할게요.',
  '영어로 답하는 걸로 바꿀게요.'
]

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
  const pairs = []
  const files = await readdir(dir)
  assert.equal(files.length, 6)
  for (const file of files) {
    const text = await readFile(join(dir, file), 'utf8')
    assert.ok(!text.includes('Pine!978'))
    const lines = text.trimEnd().split('\n')
    const [user, ...rest] = lines.map((line) => JSON.parse(line))
    const reply = rest.pop()
    assert.deepEqual(
      rest.map((x) => [x.role, x.text]),
      [ordinary, '[민감한 내용 제외]'].includes(user.text) ? [] : [['tool', '아이보 도구 · remember']]
    )
    assert.equal(user.role, 'user')
    assert.equal(reply.role, 'assistant')
    assert.ok(reply.text)
    pairs.push([user.text, reply.text])
    ids.set(
      createHash('sha256')
        .update(lines[0] + '\n')
        .digest('hex'),
      user.text
    )
  }
  assert.equal(ids.size, 6)
  const expected = [preference, preference, second, second, ordinary, '[민감한 내용 제외]']
  assert.deepEqual(pairs.sort(), expected.map((text, i) => [text, answers[i]]).sort())
  return ids
}

test('T6.1 · 실제 대화 → 단일 야간 검증 → 모바일 저장 및 건너뛰기 → 개인 규칙', async (t) => {
  const { api, root, project, projectId, home, day, at, ctx, desktop, mobile, visitor } = await fixture(
    t,
    [
      ...answers.map((text, i) => async (_actor, turn) => {
        const topic = ['language', 'language', 'summary', 'summary', null, null, 'language'][i]
        if (topic) {
          const result = await turn.execute({ name: 'remember', args: { topic } })
          assert.equal(result.status, 'result')
        }
        return { name: 'reply', text }
      }),
      { name: 'briefing', args: { state: 'open' } }
    ]
  )
  const base = root + '/arcadia'
  const questions = base + '/questions'
  const index = () => readFile(join(home, '_index.md'), 'utf8')
  const { page } = await desktop()
  const { member, check } = await observer(await visitor(), api, root)
  await privateRoom(home, base, api, member)
  const { page: phone, ws } = await mobile()
  await button(phone, '오늘').tap()
  const sheet = phone.locator('.sheet')
  const card = sheet.locator('.ask').filter({ hasText: '밤사이 생각해 봤어요' })
  await sheet.waitFor()
  const initial = (await api(base + '/index')).contentMd
  assert.equal(initial, '')
  const input = page.getByLabel('아이보에게 질문')
  await button(page, '지난 대화').click()
  let turn = 0
  async function ask(text) {
    t.mock.timers.tick(1000)
    await input.fill(text)
    const result = await submitted(page, project + '/instructions', () => input.press('Enter'))
    assert.ok(result.text)
    if (turn < answers.length) assert.equal(result.text, answers[turn])
    else assert.match(result.text, /남은 이슈가 없어요/)
    await page.locator('.d-message:not(.d-mine)').filter({ hasText: result.text }).last().waitFor()
    turn++
  }
  for (const text of [preference, preference, second, second, ordinary, sensitive]) await ask(text)
  const ids = await originals(home, day)
  const notes = await api(base + '/notes')
  assert.equal(notes.length, 4)
  const folder = join(home, 'notes', projectId)
  const files = await readdir(folder)
  assert.equal(files.length, 4)
  assert.deepEqual(
    new Set(notes.map((n) => n.sourceTranscriptId)),
    new Set([...ids].filter(([, text]) => text === preference || text === second).map(([id]) => id))
  )
  for (const n of notes) {
    assert.equal(n.status, 'candidate')
    assert.equal(n.projectId, projectId)
    assert.equal(ids.get(n.sourceTranscriptId), n.contentMd)
    const file = files.find((name) => name.endsWith('_' + n.id + '.md'))
    assert.ok(file)
    assert.ok((await readFile(join(folder, file), 'utf8')).includes(n.contentMd))
    const row = await ctx.db.one(sql`SELECT project_id, source_transcript_id, content_md
      FROM arcadia_notes WHERE id=${n.id}`)
    assert.equal(row.project_id, projectId)
    assert.equal(row.source_transcript_id, n.sourceTranscriptId)
    assert.equal(row.content_md, n.contentMd)
  }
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
  await page.getByText('저장된 규칙이 없어요.', { exact: true }).waitFor()
  await button(page, '규칙으로 저장').waitFor()
  const accepted = await submitted(phone, decision, () => button(card, '네, 늘 그렇게').tap())
  assert.equal(accepted.status, 'accepted')
  await card.waitFor({ state: 'hidden' })
  const saved = await index()
  assert.equal(saved, '- [project ' + projectId + '] ' + preference)
  await page.locator('.d-global').getByTitle('새로고침', { exact: true }).click()
  await page.getByText('인수 시험 · ' + preference, { exact: true }).waitFor()
  await page.getByText('새 질문이 없어요.', { exact: true }).waitFor()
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
  const dismissed = await submitted(phone, questions + '/' + next.id, () => button(card, '아니요').tap())
  assert.equal(dismissed.status, 'dismissed')
  await card.waitFor({ state: 'hidden' })
  for (const [question, status, rule] of [
    [q, 'accepted', preference],
    [next, 'dismissed', second]
  ]) {
    const row = await ctx.db.one(sql`SELECT status, proposed_rule_md, evidence_transcript_ids_json
      FROM arcadia_morning_questions WHERE id=${question.id}`)
    assert.equal(row.status, status)
    assert.equal(row.proposed_rule_md, rule)
    assert.deepEqual(JSON.parse(row.evidence_transcript_ids_json), question.evidenceTranscriptIds)
    assert.deepEqual(
      question.evidenceTranscriptIds.map((id) => ids.get(id)),
      [rule, rule]
    )
  }
  assert.equal(await index(), saved)
  assert.deepEqual(await originals(home, day), ids)

  // A superseding preference invalidates the prior evidence. The next live
  // turn must refresh context without an intervening GET /index or nightly job.
  await ask('정정: 앞으로 영어로 답변해 줘')
  await ask('남은 이슈 알려 줘')
  assert.equal(await index(), '')
  assert.equal((await api(base + '/notes')).length, 5)
})
