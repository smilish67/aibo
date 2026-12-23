import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

const startReview = { name: 'work', args: { action: 'start', source: 'selection' } }
const resume = { name: 'work', args: { action: 'resume', source: 'selection' } }
const resumeVisible = { name: 'work', args: { action: 'resume', source: 'visible' } }
const delegateByKey = { name: 'delegate', args: { target: 'DOC-1' } }
const createRoom = { name: 'create', args: { resource: 'channel' } }
const workspaceRoom = (name) => ({
  name: 'create',
  args: { resource: 'channel', name, workspace: true, access: 'public' }
})

// Two independent scripts. Keep only scope and source evidence for assertions.
// The actual instruction route owns execution, replay, access checks and writes.
/** @param {import('../../../apps/core/src/assistant/toolkit.ts').Decision[]} decisions */
async function scripted(t, decisions, outputs = [], empty = false) {
  let planned = 0,
    synthesized = 0,
    db
  const evidence = [],
    history = []
  const agent = assistant(
    {},
    async (_, input) => {
      evidence.push(input.references.join('\n'))
      return outputs[synthesized++] ?? null
    },
    async (_, turn) => {
      history.push({ scope: turn.scope, size: turn.history.length, recent: turn.recent })
      return decisions[planned++] ?? null
    }
  )
  const env = await desktop(t, undefined, {
    empty,
    companion: async (ctx) => {
      db = ctx.db
      await agent(ctx)
    }
  })
  t.after(() => {
    assert.equal(planned, decisions.length, 'planning turns')
    assert.equal(synthesized, outputs.length, 'synthesis turns')
  })
  // Material sessions stay open for more work. Issue delegation completes
  // independently of the issue state. Personal uploads stay local to Core.
  async function savedReview(reply, expected, ids, status = 'active') {
    assert.ok(reply.anchorId)
    const [link] = reply.links
    assert.equal(link.kind, 'report')
    assert.equal(link.projectId, env.id)
    const record = await db.one(sql`SELECT a.status, c.payload_json FROM session_anchors a
      JOIN board_cards c ON c.project_id=a.project_id AND c.created_by=a.user_id
      WHERE a.id=${reply.anchorId} AND a.project_id=${env.id} AND a.area_id='main'
      AND c.id=${link.id} AND c.personal=1 AND c.card_type='artifact' AND c.removed_at IS NULL`)
    assert.equal(record?.status, status)
    const payload = JSON.parse(record.payload_json)
    assert.equal(payload.workSessionId, reply.anchorId)
    if (typeof expected === 'number') assert.equal(payload.text, outputs[expected])
    else {
      assert.equal(synthesized, outputs.length)
      assert.ok(payload.text.startsWith('# ') && payload.text.includes(expected.localExcerpt))
    }
    assert.deepEqual(
      payload.sources.map((s) => s.id),
      ids
    )
  }
  return { ...env, savedReview, evidence, history, db }
}

function conversation({ page, field, response, root }) {
  const composer = field('아이보에게 질문')
  const turns = page.locator('.d-message:not(.d-mine)')
  async function say(text, path = root + '/instructions') {
    await composer.fill(text)
    return (await response(path, () => composer.press('Enter'))).json()
  }
  return { composer, say, turns }
}
test('Ask naturally, land in the new room, send the first message, return and reopen the saved result', async (t) => {
  const env = await scripted(t, [
    createRoom,
    { name: 'reply', text: '네, 지금 열어 둔 방이에요.' },
    { name: 'reply', text: '여기서 첫 글을 써 볼까요?' },
    { name: 'reply', text: '좋아요.' }
  ])
  const { page, api, field, button, ws, tab } = env
  const { say, turns } = conversation(env)
  const reply = await say('채널하나 생성해봐')
  const room = page.locator('.bz-title')
  const [link] = reply.links
  await expect(room).toHaveAttribute('data-aibo-room', link.id)
  await expect(room).toHaveAttribute('data-aibo-guide', '')
  await expect(turns).toHaveCount(1)
  assert.doesNotMatch(await turns.innerText(), /승인|플랫폼|토큰|Slack|Teams|Discord/i)
  for (const text of ['당연히 아이보에 채널있잖아', '테스트라 아무렇게나', 'ㅇㅇ']) await say(text)
  await expect(turns).toHaveCount(4)
  assert.ok(env.history[0].scope)
  assert.equal(new Set(env.history.map((h) => h.scope)).size, 1)
  assert.equal(env.history[0].size, 0)
  assert.equal(env.history[1].recent, 'channel')
  assert.ok(env.history[3].size > 0)
  assert.equal((await api(ws + '/channels'))[0].projectId, env.id)
  assert.equal((await api(ws + '/channels')).length, 1)
  const input = field('메시지')
  await input.fill('지금 여기서 시작해요')
  await input.press('Enter')
  await expect(page.locator('.aw-message[data-delivery=sent]')).toContainText('지금 여기서 시작해요')
  await page.keyboard.press('Escape')
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await turns.first().locator('[data-result=channel]').click()
  await expect(room).toHaveAttribute('data-aibo-room', link.id)
  await expect(page.locator('.aw-message')).toContainText('지금 여기서 시작해요')
  await expect(button('승인')).toHaveCount(0)
})
test('Workspace with zero projects can converse, create a workspace room and start a managed project', async (t) => {
  const env = await scripted(
    t,
    [workspaceRoom('출발'), { name: 'create', args: { resource: 'project', name: '작업 기록' } }],
    [],
    true
  )
  const { page, api, ws, tab } = env
  const { say, composer } = conversation(env)
  await expect(composer).toBeEditable()
  assert.equal((await api(ws + '/projects')).length, 0)
  await say('아이보에 #출발 채널 만들어 줘', ws + '/instructions')
  await expect(page.locator('.bz-title strong')).toContainText('출발')
  assert.equal((await api(ws + '/channels'))[0].projectId, null)
  await page.keyboard.press('Escape')
  const out = await say('“작업 기록”이라는 프로젝트 만들어 줘', ws + '/instructions')
  await expect(tab('보드')).toBeVisible()
  const [p] = await api(ws + '/projects')
  assert.equal(p.name, '작업 기록')
  assert.equal(p.id, out.links[0].projectId)
  await expect(page.locator('.d-desk:visible')).toHaveAttribute('data-project', p.id)
  const messages = page.locator('.d-message:not(.d-mine)')
  await expect(messages).toHaveCount(2)
  await expect(messages.locator('[data-result=project]')).toHaveCount(1)
  await messages.locator('[data-result=channel]').click()
  await expect(page.locator('.bz-title strong')).toContainText('출발')
})
test('Delayed results offer a way back instead of replacing a new task. Links are scoped to one real object', async (t) => {
  const env = await scripted(t, [
    { name: 'create', args: { resource: 'channel', name: '품질' } },
    { name: 'create', args: { resource: 'document', name: '검토 메모' } },
    { name: 'create', args: { resource: 'issue', name: '제목 확인' } }
  ])
  const { page, field, button, root, api } = env
  const { say, composer, turns } = conversation(env)
  let proceed, started
  const gate = new Promise((r) => {
      proceed = r
    }),
    sending = new Promise((r) => {
      started = r
    })
  await page.route(
    '**/instructions',
    async (r) => {
      started()
      await gate
      await r.continue()
    },
    { times: 1 }
  )
  const out = say('“품질” 채널을 생성해 주세요')
  await sending
  try {
    await composer.fill('다음 부탁을 적는 중')
  } finally {
    proceed()
  }
  const result = await out
  await expect(button('결과 보기')).toBeVisible()
  await expect(page.locator('.bz-title')).toHaveCount(0)
  await expect(composer).toHaveValue('다음 부탁을 적는 중')
  await button('결과 보기').click()
  await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', result.links[0].id)
  await expect(composer).toHaveValue('다음 부탁을 적는 중')
  await page.keyboard.press('Escape')
  await say('“검토 메모”라는 문서를 하나 만들어 줘')
  await expect(field('문서 제목')).toHaveValue('검토 메모')
  assert.equal((await api(root + '/documents')).length, 1)
  await expect(turns).toHaveCount(2)
  await say('제목 확인 이슈를 등록해줘')
  await expect(page.locator('.aw-detail')).toBeVisible()
  assert.equal((await api(root + '/issues'))[0].title, '제목 확인')
})

test('Brief conversation, a personal comparison on the canvas, real source navigation and a spoken return to the report', async (t) => {
  const env = await scripted(
    t,
    [
      { name: 'review', args: { source: 'selection', format: 'report', layout: 'table' } },
      { name: 'reopen', args: { target: 'recent' } }
    ],
    [
      '# 견적 비교\n\n두 번째가 이틀 빠르지만 20원 더 비쌉니다.\n\n| 구분 | 납기 | 단가 |\n| --- | --- | --- |\n| 첫 번째 | 4일 | 100원 |\n| 두 번째 | 2일 | 120원 |'
    ]
  )
  const { active, note, api, root, tab } = env
  const { say, turns } = conversation(env)
  const left = await note('첫 번째 견적', '납기는 4일, 단가 100원')
  const right = await note('두 번째 견적', '납기는 2일, 단가 120원')
  const tile = (id) => active.locator('article[data-card-id="' + id + '"]')
  await tile(left.id).press('Space')
  await tile(right.id).press('Shift+Space')
  const answer = await say('선택한 자료 두 개를 표로 비교해 줘')
  assert.ok(answer.text.length < 150 && !answer.text.includes('|'))
  const [link] = answer.links
  assert.equal(link.kind, 'report')
  await expect(tile(link.id)).toBeVisible()
  assert.ok(env.evidence[0].includes('100원') && env.evidence[0].includes('120원'))
  const saved = (await api(root + '/board')).find((c) => c.id === link.id)
  assert.ok(saved.personal)
  assert.deepEqual(
    saved.payload.sources.map((s) => s.id),
    [left.id, right.id]
  )
  await expect(turns).toHaveCount(1)
  await turns.last().locator('[data-result=report]').click()
  const report = active.locator('article[data-report="' + link.id + '"]')
  await expect(report.locator('table tbody tr')).toHaveCount(2)
  await expect(report.locator('table')).toContainText('100원')
  await expect(report.locator('table')).toContainText('120원')
  const origin = report.getByRole('contentinfo', { name: '작성 근거' }).or(report.locator('.d-evidence'))
  await expect(origin).toContainText('나만 보기')
  await origin.locator('button').filter({ hasText: '첫 번째 견적' }).click()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await expect(tile(left.id)).toHaveAttribute('data-spotlight', /.*/)
  await say('보고서 다시 보여 줘')
  await expect(report).toBeVisible()
  await expect(active.locator('[data-report]:visible')).toHaveCount(1)
  assert.equal((await api(root + '/board')).filter((c) => c.cardType === 'artifact').length, 1)
})
test('A spoken section request jumps into the open Markdown document, not another new tab', async (t) => {
  const env = await scripted(t, [
    {
      name: 'present',
      args: {
        title: '비용 검토',
        markdown: '# 비용 검토\n\n## 제품 원가\n\n비용입니다.\n\n## 배송 조건\n\n주말은 제외합니다.'
      }
    },
    { name: 'reopen', args: { target: 'visible', section: 2 } }
  ])
  const { say, turns } = conversation(env)
  const { active } = env
  const out = await say(
    '“비용 검토” 보고서를 만들어 줘\n# 비용 검토\n\n## 제품 원가\n\n비용입니다.\n\n## 배송 조건\n\n주말은 제외합니다.'
  )
  assert.equal(out.links[0].kind, 'report')
  await turns.last().locator('[data-result=report]').click()
  const article = active.locator('article[data-report="' + out.links[0].id + '"]')
  await expect(article.locator('h2')).toHaveCount(2)
  const result = await say('두 번째 항목 보여줘')
  assert.equal(result.links[0].heading, '배송 조건')
  await expect(article.locator('h2').last()).toBeFocused()
  await expect(article).toHaveCount(1)
})

test('First conversation restores a lost response, retries the same request ID and never displaces a newer draft', async (t) => {
  const env = await scripted(t, [workspaceRoom('처음 대화'), workspaceRoom('새 대화')], [], true)
  const { page, ws, api, button } = env
  const { composer, turns } = conversation(env)
  const target = '**/instructions'
  const ids = []
  let release, arrive
  const held = new Promise((r) => {
    release = r
  })
  const started = new Promise((r) => {
    arrive = r
  })
  await page.route(target, async (r) => {
    ids.push(r.request().postDataJSON().id)
    if (ids.length === 1) {
      // Commit the operation and drop its response on the way back.
      const response = await r.fetch()
      assert.equal(response.status(), 200)
      await r.abort()
    } else if (ids.length === 3) {
      arrive()
      await held
      await r.fulfill({ status: 409, json: { error: 'conflict' } })
    } else await r.continue()
  })
  const prompt = '채널 하나 만들어 줘'
  await composer.fill(prompt)
  await composer.press('Enter')
  await expect(button('다시 보내기')).toBeVisible()
  await expect(composer).toHaveValue(prompt)
  await button('다시 보내기').click()
  await expect(page.locator('.bz-title[data-aibo-room]')).toBeVisible()
  assert.equal(ids[0], ids[1])
  await expect(turns).toHaveCount(1)
  assert.equal((await api(ws + '/channels')).length, 1)
  await page.keyboard.press('Escape')
  await composer.fill('“새 대화” 채널 만들어줘')
  await composer.press('Enter')
  await started
  await composer.fill('다음에 할 부탁')
  release()
  await expect(button('다시 보내기')).toBeVisible()
  await expect(composer).toHaveValue('다음에 할 부탁')
  await button('다시 보내기').click()
  await expect(page.locator('.bz-title')).toContainText('새 대화')
  assert.equal(ids[2], ids[3])
  await expect(composer).toHaveValue('다음에 할 부탁')
  assert.equal((await api(ws + '/channels')).length, 2)
})

test('A lost first project reply still belongs to the workspace. Retry never creates a second project or replaces a later draft', async (t) => {
  const env = await scripted(
    t,
    [{ name: 'create', args: { resource: 'project', name: '인터뷰 기록' } }],
    [],
    true
  )
  const { page, ws, api, button, project } = env
  const { composer, turns } = conversation(env)
  const ids = []
  const gate = Promise.withResolvers()
  await page.route('**/workspaces/*/instructions', async (route) => {
    ids.push(route.request().postDataJSON().id)
    if (ids.length > 1) return route.continue()
    const res = await route.fetch()
    assert.equal(res.status(), 200)
    await gate.promise
    await route.abort('failed')
  })
  const prompt = '“인터뷰 기록” 프로젝트 만들어 줘'
  await composer.fill(prompt)
  await composer.press('Enter')
  try {
    await expect(page.locator('.d-desk:visible')).toHaveCount(1)
    await composer.fill('이어 쓸 글')
  } finally {
    gate.resolve()
  }
  await button('다시 보내기').click()
  await expect(turns.locator('[data-result=project]')).toHaveCount(1)
  await expect(composer).toHaveValue('이어 쓸 글')
  assert.equal(ids.length, 2)
  assert.equal(ids[0], ids[1])
  assert.equal((await api(ws + '/projects')).length, 1)
  await project('별도 원고', 'NEXT')
  await expect(composer).toHaveValue('')
  await expect(turns).toHaveCount(0)
})

test('Work session · select a source, review it, reload and open the same result from both the conversation and the session', async (t) => {
  const env = await scripted(
    t,
    [startReview, { name: 'work', args: { action: 'status', source: 'latest' } }, resume],
    [
      '# 출간 준비\n\n표지를 언제 확정하나요?\n\n## 남은 일\n\n- 시안 전달',
      '# 출간 준비 후속 검토\n\n시안 전달 후 표지 확정일을 정하세요.'
    ]
  )
  const { page, active, note, api, root, tab } = env
  const { say, turns, composer } = conversation(env)
  const source = await note('출간 준비', '표지를 언제 확정하나요?\n- [ ] 시안 전달\n- [x] 종료된 일')
  const tile = (id) => active.locator('article[data-card-id="' + id + '"]')
  await tile(source.id).press('Space')
  const start = await say('원고 검토 작업을 시작해 줘')
  const [link] = start.links
  assert.equal(link.kind, 'report')
  await env.savedReview(start, 0, [source.id])
  assert.ok(start.text.length < 150)
  const first = active.locator('article[data-report="' + link.id + '"]:visible')
  await expect(turns.last().locator('[data-result=report]')).toBeVisible()
  await tile(start.anchorId).locator('[data-action=open]').click()
  const recent = page.getByRole('button', { name: /최근 결과 열기/ })
  await recent.press('Enter')
  await expect(first).toContainText('표지를 언제 확정하나요?')
  await expect(first).toContainText('시안 전달')
  await expect(first.locator('.d-evidence')).toContainText('출간 준비')
  // Confirm the saved tab was restored and the board switch finished before
  // starting another turn. The composer can become editable during restoration.
  await page.reload()
  await expect(composer).toBeEditable()
  await expect(first).toBeVisible()
  await tab('보드').click()
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await expect(tile(start.anchorId)).toBeVisible()
  const again = await say('우리 어디까지 했지?')
  assert.equal(again.anchorId, start.anchorId)
  assert.equal(again.links[0].id, link.id)
  await expect(turns.last()).toContainText(again.text)
  const reopen = turns.last().locator('[data-result=report]')
  await reopen.focus()
  await expect(reopen).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(first).toBeVisible()
  // Reopening from chat must reuse the active session's file tab; otherwise
  // "close related tabs" would strand the duplicate in the project.
  const opened = await api(root + '/tabs')
  const reportTabs = opened.tabs.filter((tab) => tab.resourceId === link.id)
  assert.equal(reportTabs.length, 1)
  assert.equal(reportTabs[0].anchorId, start.anchorId)
  assert.equal(opened.activeTabId, reportTabs[0].id)
  await turns.last().getByRole('button', { name: '세션 보기' }).click()
  await composer.fill('이어서 검토해 줘')
  await expect(tile(start.anchorId)).toHaveAttribute('data-spotlight', /.*/)
  await expect(composer).toBeFocused()
  const more = await (
    await env.response(root + '/instructions', () => page.keyboard.press('Enter'))
  ).json()
  assert.equal(more.anchorId, start.anchorId)
  assert.notEqual(more.links[0].id, link.id)
  await env.savedReview(more, 1, [source.id])
  await tile(start.anchorId).locator('[data-action=open]').click()
  await recent.click()
  await expect(active.locator('article[data-report="' + more.links[0].id + '"]:visible')).toContainText(
    '시안 전달'
  )
  const all = await api(root + '/board')
  assert.equal(all.filter((c) => c.cardType === 'anchor').length, 1)
  assert.equal(all.filter((c) => c.cardType === 'artifact' && c.personal).length, 2)
})

test('Workspace thread recap · use @아이보 before creating any projects and keep the reply in its thread', async (t) => {
  const recap = '**질문**\n\n• 초안을 언제 검토하나요?\n\n**남은 일**\n\n- 원고 취합'
  const env = await scripted(t, [workspaceRoom('기획')], [recap], true)
  const { ws, api, field, page } = env
  const { say } = conversation(env)
  const created = await say('아이보에 #기획 채널 만들어 줘', ws + '/instructions')
  const room = created.links[0].id
  await expect(page.locator('.bz-title')).toHaveAttribute('data-aibo-room', room)
  const input = field('메시지')
  await input.fill('초안을 언제 검토하나요?\n- [ ] 원고 취합')
  await input.press('Control+Enter')
  const first = page
    .locator('.aw-message[data-delivery=sent]')
    .filter({ hasText: '초안을 언제 검토하나요?' })
    .first()
  await first.hover()
  await first.getByRole('button', { name: '답글', exact: true }).click()
  const reply = field('스레드 답장')
  await reply.fill('@아이보 이 스레드의 질문과 남은 일 정리해 줘')
  await reply.press('Enter')
  await expect(reply).toHaveValue('')
  const written = page.locator('.aw-thread article').filter({ hasText: '• 초안을 언제 검토하나요?' })
  await expect(written).toContainText('초안을 언제 검토하나요?')
  assert.equal((await api(ws + '/projects')).length, 0)
  const path = ws + '/channels/' + room + '/messages'
  const roots = await api(path)
  assert.equal(roots.length, 1)
  const replies = await api(path + '?parentMessageId=' + roots[0].id)
  assert.deepEqual(
    replies.map((m) => m.authorType),
    ['user', 'aibo']
  )
  assert.equal(replies[1].clientMsgId, replies[0].id)
  assert.equal(replies[1].parentMessageId, roots[0].id)
  assert.equal(replies[1].contentMd, recap)
  const saved = await env.db.one(sql`SELECT content_md FROM messages
    WHERE channel_id=${room} AND parent_message_id=${roots[0].id}
    AND author_type='aibo' AND client_msg_id=${replies[0].id} AND deleted_at IS NULL`)
  assert.equal(saved?.content_md, recap)
  // A workspace mention belongs to its thread and has no project to host an anchor.
  assert.deepEqual(await env.db.rows(sql`SELECT id FROM session_anchors`), [])
  assert.ok(env.evidence[0].includes('원고 취합'))
})

test('An open report keeps the conversation in its session when another review was started later', async (t) => {
  const env = await scripted(
    t,
    [startReview, startReview, resumeVisible],
    [
      '# 인쇄 일정\n\n표지 작업 종료일을 확인하세요.',
      '# 보도자료\n\n인터뷰 일정 확인이 필요합니다.',
      '# 인쇄 일정 후속 검토\n\n표지 작업 완료일은 아직 미정입니다.'
    ]
  )
  const { active, api, page, root, note } = env
  const { say, turns } = conversation(env)
  const source = await note('인쇄', '표지 작업을 언제 끝내나요?')
  await active.locator('article[data-card-id="' + source.id + '"]').press('Space')
  const first = await say('표지 검토를 맡아 줘')
  const [link] = first.links
  await expect(turns.first().locator('[data-result=report]')).toBeVisible()
  const other = await note('보도자료', '인터뷰 일정을 확인했나요?')
  const second = await api(root + '/instructions', {
    projectId: first.links[0].projectId,
    prompt: '보도자료 검토를 맡아 줘',
    id: crypto.randomUUID(),
    blockIds: [other.id]
  })
  assert.ok(second.anchorId && second.anchorId !== first.anchorId)
  await env.savedReview(first, 0, [source.id])
  await env.savedReview(second, 1, [other.id])
  await turns.first().locator('[data-result=report]').click()
  await expect(active.locator('article[data-report="' + link.id + '"]:visible')).toContainText(
    '표지 작업'
  )
  const request = page.waitForRequest(
    (r) => r.url().endsWith(root + '/instructions') && r.method() === 'POST'
  )
  const more = await say('이걸로 이어서 해 줘')
  assert.deepEqual((await request).postDataJSON().subject, { kind: 'report', id: link.id })
  assert.equal(more.anchorId, first.anchorId)
  await env.savedReview(more, 2, [source.id])
  assert.ok(env.evidence[2].includes('표지 작업') && !env.evidence[2].includes('인터뷰'))
  const saved = (await api(root + '/board')).find((c) => c.id === more.links[0].id)
  assert.deepEqual(
    saved.payload.sources.map((r) => r.id),
    [source.id]
  )
  assert.match(saved.payload.text, /표지 작업/)
  assert.doesNotMatch(saved.payload.text, /인터뷰/)
})

test('The next request is independent of sent materials, including an issue opened in between', async (t) => {
  const env = await scripted(
    t,
    [
      startReview,
      { name: 'delegate', args: { target: 'visible' } },
      resume,
      { name: 'calendar', args: { range: 'tomorrow' } },
      { name: 'web', args: { address: 1 } },
      delegateByKey,
      resume
    ],
    [
      '# 원고 확인\n\n메모는 이슈에서 제외하세요.',
      '# 오디오 점검\n\n점검 항목이 비어 있습니다.',
      '# 오디오 재검토\n\n점검 항목부터 작성하세요.',
      '# 오디오 확인\n\n점검 범위를 확인하세요.',
      '# 원고 재검토\n\n메모를 별도로 보관하세요.'
    ]
  )
  const { active, api, page, root, note, button } = env
  const { say, turns } = conversation(env)
  const source = await note('고친 원고', '여기 있는 메모가 이슈에 섞이면 안 됩니다.')
  const tile = (id) => active.locator('article[data-card-id="' + id + '"]')
  const issue = await api(root + '/issues', { title: '오디오 점검' })
  await tile(source.id).press('Space')
  const first = await say('이 자료 검토를 맡아 줘')
  await env.savedReview(first, 0, [source.id])
  await expect(turns.first().locator('[data-result=report]')).toBeVisible()
  await page.getByTestId('nav-issues').click()
  await page.locator('.aw-open').filter({ hasText: issue.issueKey }).click()
  await expect(page.locator('.pl-detail:visible')).toHaveAttribute('data-aibo-issue', issue.id)
  const review = await say('이 이슈 검토를 맡아 줘')
  assert.ok(review.anchorId && review.anchorId !== first.anchorId)
  await turns.last().getByRole('button', { name: '세션 보기' }).click()
  await expect(tile(review.anchorId)).toHaveAttribute('data-spotlight', /.*/)
  const resumed = await say('이어서 검토해 줘')
  assert.equal(resumed.anchorId, review.anchorId)
  await env.savedReview(review, 1, [issue.id], 'completed')
  await env.savedReview(resumed, 2, [issue.id], 'completed')
  assert.ok(env.evidence[2].includes('오디오 점검') && !env.evidence[2].includes('고친 원고'))
  const rows = await api(root + '/board')
  const report = rows.find((c) => c.id === resumed.links[0].id)
  assert.deepEqual(
    report.payload.sources.map((s) => s.id),
    [issue.id]
  )
  assert.doesNotMatch(report.payload.text, /고친 원고|여기 있는 메모/)
  await expect(button('고친 원고 참조 해제')).toHaveCount(0)
  const calendar = await say('내일 일정 알려 줘')
  assert.match(calendar.text, /Google/)
  const web = await say('https://example.invalid 열어 줘')
  assert.match(web.text, /브라우저/)
  const byKey = await say(issue.issueKey + ' 검토를 맡아 줘')
  assert.equal(byKey.links[1].id, issue.id)
  await turns.first().getByRole('button', { name: '세션 보기' }).click()
  await expect(tile(first.anchorId)).toHaveAttribute('data-spotlight', /.*/)
  const old = await say('이어서 검토해 줘')
  assert.equal(old.anchorId, first.anchorId)
  await env.savedReview(byKey, 3, [issue.id], 'completed')
  await env.savedReview(old, 4, [source.id])
  const restarted = (await api(root + '/board')).find((c) => c.id === old.links[0].id)
  assert.deepEqual(
    restarted.payload.sources.map((s) => s.id),
    [source.id]
  )
})

test('Sent chips disappear independently of later drops and failed sends retain the right sources', async (t) => {
  const env = await scripted(t, [startReview, resume], ['# 연간 계획\n\n올해 계획을 구체화하세요.'])
  const { active, page, root, note, button, field } = env
  const { say, turns } = conversation(env)
  const source = await note('처음', '올해 계획')
  const chip = (name) => button(name + ' 참조 해제')
  const q = field('아이보에게 질문')
  const tile = active.locator('article[data-card-id="' + source.id + '"]')
  await tile.press('Space')
  const held = Promise.withResolvers()
  const sent = Promise.withResolvers()
  await page.route(
    '**' + root + '/instructions',
    async (route) => {
      sent.resolve()
      await held.promise
      await route.continue()
    },
    { times: 1 }
  )
  const first = say('이 자료 검토를 맡아 줘')
  await sent.promise
  const panel = page.getByTestId('right-amadeus-panel')
  await panel.locator('.d-discussion').drop({
    files: [{ name: '새 원고.txt', mimeType: 'text/plain', buffer: Buffer.from('확인할 질문은?') }]
  })
  await expect(chip('새 원고.txt')).toBeVisible()
  held.resolve()
  const original = await first
  await env.savedReview(original, 0, [source.id])
  await expect(turns.last().locator('[data-result=report]')).toBeVisible()
  await expect(chip('처음')).toHaveCount(0)
  await expect(chip('새 원고.txt')).toBeVisible()
  await page.route(
    '**' + root + '/instructions',
    (route) => route.fulfill({ status: 403, json: { code: 'forbidden' } }),
    { times: 1 }
  )
  await q.fill('이걸로 이어서 검토해 줘')
  await q.press('Enter')
  const retry = button('다시 보내기')
  await expect(retry).toBeVisible()
  await expect(chip('새 원고.txt')).toBeVisible()
  await expect(turns.locator('[data-result=report]')).toHaveCount(1)
  assert.equal((await env.api(root + '/board')).filter((c) => c.cardType === 'artifact').length, 1)
  const next = page.waitForRequest(
    (r) => r.url().endsWith(root + '/instructions') && r.method() === 'POST'
  )
  const retried = await (await env.response(root + '/instructions', () => retry.click())).json()
  const { blockIds } = (await next).postDataJSON()
  assert.equal(blockIds.length, 1)
  assert.notEqual(blockIds[0], source.id)
  await env.savedReview(retried, { localExcerpt: '확인할 질문은?' }, blockIds)
  assert.equal(retried.anchorId, original.anchorId)
  assert.notEqual(retried.links[0].id, original.links[0].id)
  await expect(turns.locator('[data-result=report]')).toHaveCount(2)
  await expect(turns.last().locator('[data-result=report]')).toBeVisible()
  await expect(chip('새 원고.txt')).toHaveCount(0)
})

test('Canvas ask consumes only its own selection before a keyed issue review', async (t) => {
  const env = await scripted(
    t,
    [{ name: 'review', args: { source: 'selection', format: 'report' } }, delegateByKey, delegateByKey],
    [
      '# 메모 검토\n\n이 문장은 다른 작업에서 제외하세요.',
      '# 인쇄 일정\n\n확정일을 확인하세요.',
      '# 인쇄 후속 검토\n\n인쇄 날짜가 정해지지 않았습니다.'
    ]
  )
  const { active, api, page, root, note, button, response } = env
  const { say } = conversation(env)
  const source = await note('처음 쓴 메모', '다른 일에 들어가면 안 되는 문장')
  const issue = await api(root + '/issues', { title: '인쇄 일정 확인' })
  const article = active.locator('article[data-card-id="' + source.id + '"]')
  await article.press('Space')
  const chip = button('처음 쓴 메모 참조 해제')
  await expect(chip).toBeVisible()
  const url = root + '/instructions'
  const ask = active.getByRole('button', { name: /아이보에게 묻기/ })
  const initial = await response(url, () => ask.click())
  assert.deepEqual(initial.request().postDataJSON().blockIds, [source.id])
  const initialReport = (await initial.json()).links[0]
  const initialCard = (await api(root + '/board')).find((c) => c.id === initialReport.id)
  assert.deepEqual(
    initialCard.payload.sources.map((s) => s.id),
    [source.id]
  )
  await expect(chip).toHaveCount(0)
  const next = page.waitForRequest((r) => r.url().endsWith(url) && r.method() === 'POST')
  const result = await say(issue.issueKey + ' 검토를 맡아 줘')
  assert.deepEqual((await next).postDataJSON().blockIds, [])
  assert.equal(result.links[1].id, issue.id)
  await env.savedReview(result, 1, [issue.id], 'completed')
  const saved = (await api(root + '/board')).find((row) => row.id === result.links[0].id)
  assert.deepEqual(
    saved.payload.sources.map((s) => s.id),
    [issue.id]
  )
  assert.doesNotMatch(saved.payload.text, /처음 쓴 메모|다른 일에 들어가면/)
  // A new explicit selection cannot silently override the named issue either.
  await article.press('Space')
  await expect(chip).toBeVisible()
  const byKey = await say(issue.issueKey + ' 이슈를 맡아 줘')
  assert.equal(byKey.links[1].id, issue.id)
  await env.savedReview(byKey, 2, [issue.id], 'completed')
  assert.ok(
    env.evidence
      .slice(1)
      .every((ref) => ref.includes('인쇄 일정 확인') && !ref.includes('다른 일에 들어가면'))
  )
})

for (const pendingUpload of [false, true])
  test(
    'Failed send A leaves the next drop B independent · ' + (pendingUpload ? 'uploading' : 'ready'),
    async (t) => {
      const env = await scripted(t, [startReview, startReview], ['# 첫 자료\n\n이전 문장을 검토하세요.'])
      const { active, page, root, note, button, response, api } = env
      const { composer, turns } = conversation(env)
      const source = await note('첫 자료', '이전 문장')
      const chip = (name) => button(name + ' 참조 해제')
      const url = root + '/instructions'
      const arrived = Promise.withResolvers()
      const reject = Promise.withResolvers()
      const upload = Promise.withResolvers()
      const acceptUpload = Promise.withResolvers()
      let firstAttempt = true
      await page.route(
        (u) => u.pathname === url || u.pathname === root + '/companion-files',
        async (route) => {
          if (new URL(route.request().url()).pathname === url && firstAttempt) {
            firstAttempt = false
            arrived.resolve(route.request().postDataJSON())
            await reject.promise
            return route.fulfill({ status: 403, json: { code: 'forbidden' } })
          }
          if (new URL(route.request().url()).pathname === root + '/companion-files') {
            upload.resolve()
            if (pendingUpload) await acceptUpload.promise
          }
          return route.continue()
        }
      )
      const prompt = '이 자료 검토를 맡아 줘'
      await active.locator('article[data-card-id="' + source.id + '"]').press('Space')
      await expect(chip('첫 자료')).toBeVisible()
      await composer.fill(prompt)
      await composer.press('Enter')
      const first = await arrived.promise
      assert.deepEqual(first.blockIds, [source.id])
      const retry = button('다시 보내기')
      try {
        await page
          .getByTestId('right-amadeus-panel')
          .locator('.d-discussion')
          .drop({
            files: [{ name: '두번째.txt', mimeType: 'text/plain', buffer: Buffer.from('다음 질문') }]
          })
        await upload.promise
        if (!pendingUpload) await expect(chip('두번째.txt')).toBeVisible()
        reject.resolve()
        await expect(retry).toBeVisible()
        await expect(composer).toHaveValue('')
      } finally {
        reject.resolve()
        acceptUpload.resolve()
      }
      await expect(chip('두번째.txt')).toBeVisible()
      await expect(composer).toHaveValue('')
      await expect(chip('첫 자료')).toHaveCount(0)
      await composer.press('Enter')
      await expect(retry).toBeVisible()
      // Identical wording in the new draft must stay with B when A is retried.
      await composer.fill(prompt)
      const again = await response(url, () => retry.click())
      assert.ok(
        isDeepStrictEqual(again.request().postDataJSON(), first),
        'Retry must preserve the request'
      )
      await expect(turns.last().locator('[data-result=report]')).toBeVisible()
      await expect(composer).toHaveValue(prompt)
      await expect(chip('두번째.txt')).toBeVisible()
      const next = await response(url, () => composer.press('Enter'))
      const second = next.request().postDataJSON()
      assert.notEqual(second.id, first.id)
      assert.equal(second.blockIds.length, 1)
      assert.notEqual(second.blockIds[0], source.id)
      await env.savedReview(await again.json(), 0, [source.id])
      await env.savedReview(await next.json(), { localExcerpt: '다음 질문' }, second.blockIds)
      const rows = await api(root + '/board')
      assert.equal(rows.find((c) => c.id === second.blockIds[0]).payload.title, '두번째.txt')
      await expect(chip('두번째.txt')).toHaveCount(0)
    }
  )

for (const prompt of [
  '이걸로 이어서 해 줘',
  '이 보고서로 이어서 검토해 줘',
  '이 보고서로\n이어서 검토해 줘',
  '크리스, 이걸로 이 어 서 해 줘'
]) {
  test('Open report plus a new file stays in the displayed session · ' + prompt, async (t) => {
    const env = await scripted(
      t,
      [startReview, startReview, resume],
      ['# 인쇄 일정\n\n표지 담당자를 확인하세요.', '# 방송 일정\n\n인터뷰 편집 기한 확인이 필요합니다.']
    )
    const { active, api, page, root, note, button } = env
    const { say, turns } = conversation(env)
    const original = await note('인쇄 일정', '표지 담당자를 확인해야 합니다.')
    await active.locator('article[data-card-id="' + original.id + '"]').press('Space')
    const first = await say('표지 검토를 맡아 줘')
    const report = first.links[0]
    const other = await note('방송 일정', '인터뷰 편집기한을 확인해야 합니다.')
    const second = await api(root + '/instructions', {
      projectId: report.projectId,
      id: crypto.randomUUID(),
      prompt: '방송 검토를 맡아 줘',
      blockIds: [other.id]
    })
    assert.ok(first.anchorId && second.anchorId && first.anchorId !== second.anchorId)
    await turns.first().locator('[data-result=report]').click()
    const shown = active.locator('article[data-report="' + report.id + '"]:visible')
    await expect(shown).toContainText('표지 담당자')
    await page
      .getByTestId('right-amadeus-panel')
      .locator('.d-discussion')
      .drop({
        files: [
          {
            name: '재인쇄.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('추가 부수를 결정해야 합니다.')
          }
        ]
      })
    const chip = button('재인쇄.txt 참조 해제')
    await expect(chip).toBeVisible()
    await expect(shown).toBeVisible()
    const msg = page.waitForRequest(
      (r) => r.url().endsWith(root + '/instructions') && r.method() === 'POST'
    )
    const response = await say(prompt)
    assert.equal(response.anchorId, first.anchorId)
    const rows = await api(root + '/board')
    const file = rows.find((c) => c.payload.title === '재인쇄.txt')
    await env.savedReview(first, 0, [original.id])
    await env.savedReview(second, 1, [other.id])
    assert.ok(file.personal)
    await env.savedReview(response, { localExcerpt: '추가 부수를 결정해야 합니다.' }, [file.id])
    const sent = (await msg).postDataJSON()
    assert.deepEqual(sent.blockIds, [report.id, file.id])
    assert.equal(sent.subject, undefined)
    const result = rows.find((c) => c.id === response.links[0].id)
    assert.equal(result.payload.workSessionId, first.anchorId)
    assert.deepEqual(
      result.payload.sources.map((s) => s.id),
      [file.id]
    )
    assert.match(result.payload.text, /추가 부수/)
    assert.doesNotMatch(result.payload.text, /표지 담당자|인터뷰 편집/)
    assert.deepEqual(
      rows.filter((c) => c.payload.workSessionId === second.anchorId).map((c) => c.id),
      [second.links[0].id]
    )
    await expect(chip).toHaveCount(0)
  })
}
