import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Page } from 'playwright'
import { sql } from '../../core/db/connect.ts'
import { runDreaming } from '../../core/src/arcadia/memory.ts'
import {
  button,
  client,
  fixture,
  nominate,
  register,
  submitted,
  watchdog
} from '../../../tests/acceptance/memory/fixture.mjs'

const stage = (page: Page) => page.locator('.d-global')
const open = (page: Page, name: string) => page.getByTitle(name, { exact: true }).click()

test('아르카디아 · 승인 근거, 프로젝트 범위와 이름, 비공개 기록', async (t) => {
  const responses = [
    '한국어로 답할게요.',
    '한국어로 이어 갈게요.',
    '한국어로 답할게요.',
    '한국어로 이어 갈게요.',
    '짧게 답할게요.',
    '한 문장씩 쓸게요.',
    '먼저 결론을 말할게요.',
    '결론부터 시작할게요.'
  ]
  const { api, root, projectId, ctx, home, at, desktop, visitor } = await fixture(
    t,
    responses.map((text, i) =>
      nominate(['language', 'language', 'length', 'summary'][Math.floor(i / 2)]!, text)
    )
  )
  const path = root + '/arcadia'
  const other = await api(root + '/projects', 'POST', { name: '자료실', keyPrefix: 'EX' })
  const night = at('03:00')
  const saved = '앞으로 한국어로 답변해 줘'
  const pending = '항상 문장을 짧게 써 줘'
  let turn = 0
  async function propose(id: string, prompt: string) {
    for (let i = 0; i < 2; i++) {
      t.mock.timers.tick(60000)
      const result = await api(root + '/projects/' + id + '/instructions', 'POST', {
        projectId: id,
        prompt,
        id: randomUUID()
      })
      assert.equal(result.text, responses[turn++])
    }
    assert.equal(await runDreaming(ctx, night), true)
    night.setUTCDate(night.getUTCDate() + 1)
    const [q] = await api(path + '/questions')
    assert.equal(q.proposedRuleMd, prompt)
    return q
  }
  for (const id of [projectId, other.id]) {
    const q = await propose(id, saved)
    await api(path + '/questions/' + q.id, 'POST', { decision: 'accept' })
  }
  const question = await propose(projectId, pending)
  await propose(other.id, '항상 결론부터 알려 줘')
  const notes = await api(path + '/notes')
  const before = await readFile(join(home, '_index.md'), 'utf8')
  const { page } = await desktop()
  await open(page, '인수 시험')
  await open(page, '아르카디아')
  const view = stage(page)
  const rules = view.getByRole('region', { name: '확인한 규칙' })
  const records = view.getByRole('region', { name: '기록', exact: true })
  const questions = view.getByRole('article')
  await rules.getByText('인수 시험 · ' + saved, { exact: true }).waitFor()
  await rules.getByText('자료실 · ' + saved, { exact: true }).waitFor()
  await questions.nth(1).waitFor()
  assert.equal(await records.getByText('규칙 후보').count(), 8)
  assert.equal(await rules.getByText('승인 완료').count(), 2)
  assert.equal(await questions.getByText('승인 대기').count(), 2)
  await button(view, '인수 시험만 보기').click()
  assert.equal(await questions.count(), 1)
  assert.equal(await records.getByRole('listitem').count(), 4)
  assert.equal(await rules.getByRole('listitem').count(), 1)
  assert.ok(!(await view.innerText()).includes('자료실'))
  const evidence = questions.getByRole('listitem')
  assert.equal(await evidence.count(), 0)
  await questions.getByText('근거 기록 2건 보기').click()
  assert.equal(await evidence.count(), 2)
  for (const [i, hash] of question.evidenceTranscriptIds.entries()) {
    const note = notes.find((v: { sourceTranscriptId: string }) => v.sourceTranscriptId === hash)
    assert.equal(note.projectId, projectId)
    assert.equal(await evidence.nth(i).locator('time').getAttribute('datetime'), note.createdAt)
    await evidence.nth(i).getByText(note.contentMd, { exact: true }).waitFor()
  }
  const text = await view.textContent()
  for (const id of [projectId, other.id, ...question.evidenceTranscriptIds])
    assert.ok(!text?.includes(id))
  assert.equal(await readFile(join(home, '_index.md'), 'utf8'), before)
  const accepted = await submitted(page, path + '/questions/' + question.id, () =>
    button(view, '규칙으로 저장').click()
  )
  assert.equal(accepted.status, 'accepted')
  await rules.getByText('인수 시험 · ' + pending, { exact: true }).waitFor()
  await view.getByText('새 질문이 없어요.').waitFor()
  assert.ok(
    (await readFile(join(home, '_index.md'), 'utf8')).includes(
      '- [project ' + projectId + '] ' + pending
    )
  )

  // Existing notes, questions and index lines can outlive project visibility.
  await ctx.db.rows(sql`UPDATE projects SET archived_at=${night.toISOString()} WHERE id=${other.id}`)
  await api(root + '/projects/' + projectId, 'PATCH', { name: '검토실' })
  await view.getByTitle('새로고침').click()
  await button(view, '검토실만 보기').click()
  await rules.getByText('검토실 · ' + saved, { exact: true }).waitFor()
  assert.equal(await rules.getByRole('listitem').count(), 2)
  assert.equal(await records.getByRole('listitem').count(), 4)
  assert.equal(await questions.count(), 0)
  assert.doesNotMatch(await view.innerText(), /자료실|결론부터|candidate|accepted/)

  for (const role of ['member', 'guest']) {
    const context = await visitor()
    const { user } = await register(client(context))
    await api(root + '/invites', 'POST', { userId: user.id, role })
    const peer: Page = await context.newPage()
    peer.setDefaultTimeout(10000)
    await peer.addInitScript(
      ([user, ws]) => localStorage.setItem('aibo:space:' + user, ws),
      [user.id, root.split('/').at(-1)!]
    )
    let reads = 0
    peer.on('request', (r) => {
      if (new URL(r.url()).pathname.startsWith(path)) reads++
    })
    await peer.goto('/')
    await peer.getByText('연결됨', { exact: true }).waitFor()
    await peer.getByTitle('검토실', { exact: true }).waitFor()
    await open(peer, '아르카디아')
    if (role === 'guest') {
      await stage(peer).getByText('워크스페이스 멤버만 확인할 수 있어요.').waitFor()
      assert.equal(reads, 0)
    } else {
      await stage(peer).getByText('아직 기록이 없어요.').waitFor()
      await stage(peer).getByText('저장된 규칙이 없어요.').waitFor()
      await stage(peer).getByText('새 질문이 없어요.').waitFor()
    }
    assert.ok(!(await stage(peer).innerText()).includes(saved))
  }
})

test('위키 문서방 · 명시적 허용, 텍스트 전용 열람과 해제', async (t) => {
  const { root, home, desktop, api } = await fixture(t)
  const dir = join(home, 'wiki', 'review')
  await mkdir(dir, { recursive: true })
  const content = '<a href="/api">격리 문서</a>'
  await writeFile(join(dir, 'guide.md'), content, { mode: 0o400 })
  const { page } = await desktop()
  const path = root + '/arcadia/wiki/review'
  const calls: string[] = []
  page.on('request', (r: import('playwright').Request) => {
    if (new URL(r.url()).pathname.includes('/arcadia/wiki/')) calls.push(r.method())
  })
  await open(page, '아르카디아')
  const view = stage(page)
  await view.getByText('위키 문서방 · 읽기 전용').click()
  const room = view.getByLabel('문서방 ID')
  await room.fill('../review')
  assert.equal(await button(view, '읽기 허용').isDisabled(), true)
  await room.fill('review')
  await view.getByLabel('문서 이름').fill('guide')
  assert.deepEqual(calls, [])
  await button(view, '문서 열기').click()
  await view.getByText(/읽기 허용 여부/).waitFor()
  const toggle = (name: string) => submitted(page, path, () => button(view, name).click(), 'PUT')
  assert.deepEqual(await toggle('읽기 허용'), { enabled: true })
  await button(view, '문서 열기').click()
  await view.getByText(content, { exact: true }).waitFor()
  assert.equal(await view.getByRole('link').count(), 0)
  await view.getByLabel('문서 이름').fill('missing')
  assert.equal(await view.getByText(content).count(), 0)
  await view.getByLabel('문서 이름').fill('guide')
  await button(view, '문서 열기').click()
  await view.getByText(content, { exact: true }).waitFor()
  assert.deepEqual(await toggle('허용 해제'), { enabled: false })
  await view.getByText(content).waitFor({ state: 'hidden' })
  await api(path + '/guide', 'GET', undefined, 404)
  assert.deepEqual(calls, ['GET', 'PUT', 'GET', 'GET', 'PUT'])
  assert.equal(await readFile(join(dir, 'guide.md'), 'utf8'), content)
})

test('받은 편지함과 전역 앱 · 프로젝트 전환, 정산 전과 한도 도달', async (t) => {
  const { root, desktop, api, project, day, ctx } = await fixture(t, [watchdog])
  // Narrowing down to one project is only offered where there is more than one.
  await api(root + '/projects', 'POST', { name: '자료실', keyPrefix: 'EX' })
  const { page, ws } = await desktop()
  const view = stage(page)
  await open(page, '받은 편지함')
  await view.getByText('기다리는 일이 없어요').waitFor()
  await view.getByText('Google 캘린더 및 Drive').waitFor()
  assert.equal(await view.getByText('서버에 Google 연결 설정이 필요해요.').count(), 1)
  await button(view, '인수 시험만 보기').click()
  assert.ok(!(await view.innerText()).includes('Google'))
  await open(page, '전역 앱')
  await page.keyboard.press('Escape')
  const request = page.getByLabel('아이보에게 질문')
  await request.fill('5분마다 API 사용 비용을 확인하는 도구를 "API 비용 워치독"으로 만들어 줘')
  const result = await submitted(page, project + '/instructions', () => request.press('Enter'))
  const [card] = await api(project + '/board')
  assert.equal(card.cardType, 'artifact')
  assert.equal(result.links[0].id, card.id)
  const [changed] = await Promise.all([
    ws.waitForEvent(
      'framereceived',
      (f: { payload: string }) => JSON.parse(f.payload).type === 'app:changed'
    ),
    button(page, '전역 앱 승격').click()
  ])
  const { appId } = JSON.parse(changed.payload)
  const path = root + '/apps/' + appId
  await open(page, '전역 앱')
  await view.getByText('첫 예약 실행 대기 중').waitFor()
  await view.getByText(/오늘 정산 자료를 기다리고 있어요/).waitFor()
  assert.equal(await view.getByRole('progressbar').count(), 0)
  const check = () =>
    submitted(page, path + '/tools/run_cost_check', () =>
      button(view, '지금 즉시 비용 점검 실행').click()
    )
  assert.equal((await check()).status, 'no_data')
  await view.getByText('정산 자료 없음', { exact: true }).waitFor()
  await api(path + '/spend', 'PUT', { date: day, providers: { sample: 0 } })
  await view.getByText('오늘 누적 사용량 0%').waitFor()
  assert.equal(await view.getByRole('progressbar').count(), 1)
  await api(path + '/spend', 'PUT', { date: day, providers: { sample: 50 } })
  await view.getByText('오늘 누적 사용량 100%').waitFor()
  assert.equal((await check()).status, 'over_limit')
  await view.getByText('일일 한도 도달', { exact: true }).waitFor()
  await view.getByText(/사용액 50달러/).waitFor()
  assert.doesNotMatch(await view.innerText(), /no_data|over_limit|spend_ratio|daily_limit_usd/)
  await view.getByRole('slider').press('ArrowRight')
  await submitted(page, path + '/kv', () => button(view, '저장').click(), 'PATCH')
  assert.equal((await check()).status, 'ok')
  await view.getByText('정상', { exact: true }).waitFor()
  assert.equal((await api(path + '/kv')).daily_limit_usd, 55)
  const app = await ctx.db.one(
    sql`SELECT source_artifact_id, last_status FROM global_apps WHERE id=${appId}`
  )
  assert.equal(app.source_artifact_id, card.id)
  assert.equal(app.last_status, 'ok')
  await api(root + '/projects', 'POST', { name: '보관실', keyPrefix: 'NEW' })
  await page.reload()
  await open(page, '보관실')
  await open(page, '전역 앱')
  await view.getByText('API 비용 워치독', { exact: true }).waitFor()
  await button(view, '보관실만 보기').click()
  await view.getByText('이 프로젝트에는 없어요').waitFor()
  assert.equal(await view.getByRole('slider').count(), 0)
})
