import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { expect } from 'playwright/test'
import { sql } from '../../../apps/core/db/connect.ts'
import { request as playwright } from 'playwright'
import { createAnchor } from '../../../apps/core/src/desk/tabs.ts'
import { desktop } from './fixture.mjs'

const button = (surface, name) => surface.getByRole('button', { name, exact: true })

async function submitted(page, path, action, method = 'POST') {
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === path && r.request().method() === method),
    action()
  ])
  assert.equal(response.status(), 200, method + ' ' + path)
}

/** Somebody else, with a session of their own. */
async function visitor(t, origin) {
  const context = await playwright.newContext({ baseURL: origin, extraHTTPHeaders: { origin } })
  t.after(() => context.dispose())
  const registered = await context.post('/api/auth/register', {
    data: { email: randomUUID() + '@example.invalid', password: randomUUID(), name: '손님' }
  })
  assert.equal(registered.status(), 200)
  const { user } = await registered.json()
  async function api(path, method = 'GET', data, status = 200) {
    const response = await context.fetch(path, { method, data })
    assert.equal(response.status(), status, method + ' ' + path)
    return response.json()
  }
  return { user, api }
}

/** A work session as an earlier version left it, waiting for the person to confirm a step. */
async function request(t, main = false) {
  const f = await desktop(t)
  const { ctx, ws: root, root: project, id: projectId } = f
  const api = (path, method = 'GET', data, status) => f.api(path, data, method, status)
  const actor = { ...(await api('/api/auth/me')), workspaceId: root.split('/').at(-1), role: 'owner' }
  const areaId = main ? 'main' : (await api(project + '/areas', 'POST', { name: '검토' })).id
  const scope = '?area=' + areaId
  const session = { title: '문서 점검', goalPrompt: '문서를 점검해요' }
  const { id: anchorId } = await createAnchor(ctx, { ...actor, areaId }, projectId, session)
  const challengeId = await ctx.security.challenge(actor, {
    projectId,
    anchorId,
    deviceId: actor.deviceId,
    label: '점검 요청',
    inject: async () => assert.fail('Unexpected injection')
  })
  const path = root + '/challenges'
  const [challenge] = await api(path)
  assert.equal(challenge.id, challengeId)
  const approval = root + '/approvals/' + challenge.approvalId
  const origin = new URL(f.page.url()).origin
  return {
    ...f,
    api,
    root,
    project,
    projectId,
    actor,
    scope,
    areaId,
    anchorId,
    path,
    approval,
    origin
  }
}

async function inbox(t, main = false) {
  const f = await request(t, main)
  const { page } = f
  await page.reload()
  await page.setViewportSize({ width: 600, height: 400 })
  const { active } = f
  await expect(active).toHaveAttribute('data-area', 'main')
  await submitted(page, f.project + '/tabs', () => page.keyboard.press('Control+t'), 'PUT')
  const draft = active.getByLabel('웹 주소', { exact: true })
  await draft.fill('작성 중인 주소')
  const original = await f.api(f.project + '/tabs')
  const nav = page.getByTestId('nav-inbox')
  await submitted(page, f.path, () => nav.click(), 'GET')
  const stage = page.locator('.d-global')
  const link = button(stage, '기록실 · 세션 보기')
  await expect(link).toBeVisible()
  await expect(nav.locator('em')).toHaveText('1')
  const card = active.locator('[data-card-id="' + f.anchorId + '"][data-spotlight]')
  return { ...f, draft, original, nav, stage, link, card }
}

test('Opening a pending request chooses its own area and preserves the starting tab and draft', async (t) => {
  const { page, active, link, card, areaId, draft, original, api, project, scope, anchorId, nav } =
    await inbox(t)
  await link.press('Enter')
  await expect(active).toHaveAttribute('data-area', areaId)
  await expect(button(page, '검토 작업공간')).toHaveAttribute('aria-current', 'true')
  await expect(card).toBeFocused()
  await expect(page.getByRole('tab')).toHaveCount(1)
  await expect(button(page, '작업공간 열기')).toHaveCount(0)
  await button(page, '기본 작업공간').click()
  await expect(draft).toHaveValue('작성 중인 주소')
  await nav.press('Enter')
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('작성 중인 주소')
  assert.deepEqual(await api(project + '/tabs'), original)
  assert.deepEqual(await api(project + '/anchors'), [])
  assert.deepEqual(
    (await api(project + '/anchors' + scope)).map((a) => a.id),
    [anchorId]
  )
})

test('An approved challenge opens the existing same-area anchor and the web draft survives return', async (t) => {
  const { page, link, stage, approval, card, draft, project, api, original, path } = await inbox(t, true)
  await submitted(page, approval, () => button(stage, '승인').press('Enter'))
  await expect(stage.getByLabel('인증번호')).toHaveCount(1)
  await link.click()
  await expect(card).toBeFocused()
  await page.getByRole('tab', { name: '웹 브라우저' }).click()
  await expect(draft).toHaveValue('작성 중인 주소')
  await expect.poll(() => api(project + '/tabs')).toEqual(original)
  assert.equal((await api(project + '/anchors')).length, 1)
  assert.equal((await api(path))[0].areaId, 'main')
})

test('Retry from a second area reveals an approved main session and preserves the other draft', async (t) => {
  const { page, api, project, stage, nav, approval, card, active, path, link, draft } = await inbox(
    t,
    true
  )
  await submitted(page, approval, () => button(stage, '승인').click())
  await expect(stage.getByLabel('인증번호')).toHaveCount(1)
  await page.keyboard.press('Escape')
  const area = await api(project + '/areas', 'POST', { name: '편집' })
  await button(page, '편집 작업공간').click()
  await expect(active).toHaveAttribute('data-area', area.id)
  await submitted(page, project + '/tabs', () => page.keyboard.press('Control+t'), 'PUT')
  await draft.fill('편집 중인 주소')
  await submitted(page, path, () => nav.press('Enter'), 'GET')
  await page.route('**' + path, (r) => r.fulfill({ status: 503, json: { code: 'unavailable' } }), {
    times: 1
  })
  await link.click()
  await expect(page.getByRole('status').filter({ hasText: '서비스 연결' })).toBeVisible()
  await expect(stage.getByLabel('인증번호')).toHaveCount(1)
  await link.press('Enter')
  await expect(active).toHaveAttribute('data-area', 'main')
  await expect(card).toBeFocused()
  await button(page, '편집 작업공간').press('Enter')
  await expect(draft).toHaveValue('편집 중인 주소')
})

test('A stale archived anchor cannot send the user to an unrelated board', async (t) => {
  const { page, link, ctx, stage, anchorId, draft, nav, path, api } = await inbox(t)
  // Normal archival rejects pending challenges. Simulate an inconsistent older row without a WS event.
  await ctx.db.rows(sql`UPDATE session_anchors SET status='archived' WHERE id=${anchorId}`)
  await link.click()
  await expect(stage).toContainText('기다리는 일이 없어요')
  await expect(nav.locator('em')).toHaveCount(0)
  assert.deepEqual(await api(path), [])
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('작성 중인 주소')
})

test('A late session lookup cannot undo rejection and archive', { timeout: 30000 }, async (t) => {
  const { page, link, stage, api, path, draft, project, scope, anchorId, approval } = await inbox(t)
  // Hold an actual successful response while another client resolves the request.
  const held = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route(
    '**' + path,
    async (r) => {
      const response = await r.fetch()
      held.resolve()
      await release.promise
      await r.fulfill({ response, headers: { ...response.headers(), 'x-inbox-test': 'late' } })
    },
    { times: 1 }
  )
  const late = page.waitForResponse(
    (r) => new URL(r.url()).pathname === path && r.headers()['x-inbox-test'] === 'late'
  )
  try {
    await link.press('Enter')
    await held.promise
    const archive = project + '/anchors/' + anchorId + scope
    const blocked = await api(archive, 'PATCH', { status: 'archived' }, 409)
    assert.equal(blocked.code, 'challenge_pending')
    await api(approval, 'POST', { decision: 'reject' })
    await api(archive, 'PATCH', { status: 'archived' })
    await expect(stage).toContainText('기다리는 일이 없어요')
  } finally {
    release.resolve()
  }
  await (await late).finished()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('작성 중인 주소')
  assert.deepEqual(await api(path), [])
})

test('Only the bound owner can resolve an area and stale project, anchor and area records fail closed', async (t) => {
  const { origin, api, root, ctx, actor, projectId, project, anchorId, areaId, path } = await request(t)
  const { user, api: other } = await visitor(t, origin)
  await other(path, 'GET', undefined, 403)
  await api(root + '/invites', 'POST', { userId: user.id, role: 'member' })
  assert.deepEqual(await other(path), [])
  await other(project + '/anchors?area=' + areaId, 'GET', undefined, 404)
  assert.deepEqual(await other(root + '/approvals'), [])
  const [live] = await api(path)
  assert.equal(live.areaId, areaId)
  assert.deepEqual(Object.keys(live).sort(), [
    'anchorId',
    'approvalId',
    'approvalStatus',
    'areaId',
    'challengeId',
    'expiresAt',
    'id',
    'label',
    'projectId'
  ])
  const { db } = ctx
  await db.rows(
    sql`UPDATE project_areas SET user_id=${user.id} WHERE project_id=${projectId} AND id=${areaId}`
  )
  assert.deepEqual(await api(path), [])
  await db.rows(sql`UPDATE session_anchors SET user_id=${user.id} WHERE id=${anchorId}`)
  assert.deepEqual(await api(path), [])
  assert.deepEqual(await other(path), [])
  await db.rows(sql`UPDATE session_anchors SET user_id=${actor.user.id} WHERE id=${anchorId}`)
  await db.rows(
    sql`UPDATE project_areas SET user_id=${actor.user.id} WHERE project_id=${projectId} AND id=${areaId}`
  )
  assert.deepEqual(await api(path), [live])
  await db.rows(sql`UPDATE projects SET archived_at=${new Date().toISOString()} WHERE id=${projectId}`)
  assert.deepEqual(await api(path), [])
})

test('Moving only the anchor card to trash suspends navigation until it is restored', async (t) => {
  const { api, project, path, anchorId, scope, areaId } = await request(t)
  const [card] = await api(project + '/board' + scope)
  assert.equal(card.id, anchorId)
  const items = await api(project + '/board/trash' + scope, 'POST', {
    items: [{ id: card.id, revision: card.revision }]
  })
  assert.equal((await api(path))[0].areaId, null)
  await api(project + '/board/trash' + scope, 'POST', { items, restore: true })
  assert.equal((await api(path))[0].areaId, areaId)
})
