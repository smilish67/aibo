import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { request } from 'playwright'
import { expect } from 'playwright/test'
import { assistant } from '../../../apps/core/src/assistant/index.ts'
import { transcript, desktop } from './fixture.mjs'

transcript.open = true

function memoDesktop(t, content) {
  let decisions = 0
  const companion = assistant(
    {},
    async () => null,
    async () => {
      decisions++
      return { name: 'create', args: { resource: 'memo', content } }
    }
  )
  t.after(() => assert.equal(decisions, 1))
  return desktop(t, undefined, { companion })
}

async function queue({ page, field }, text, next = '') {
  const input = field('아이보에게 질문')
  await page.context().setOffline(true)
  await expect(page.locator('.d-network.offline')).toHaveCount(1)
  await input.fill(text)
  await input.press('Enter')
  await expect(page.locator('.d-network')).toContainText('대기 1')
  await expect(input).toHaveValue('')
  if (next) await input.fill(next)
  await page.context().setOffline(false)
  await page.locator('.d-network.online').waitFor()
  await expect(page.locator('.d-network.online')).not.toContainText('대기', { timeout: 8000 })
}

test('Rejected offline instruction survives another failure and retries once without replacing new work', async (t) => {
  const env = await memoDesktop(t, '회의 준비')
  const { page, field, button, api, root } = env
  const input = field('아이보에게 질문')
  const retry = button('다시 보내기')
  const prompt = '메모: 회의 준비'
  const draft = '아직 쓰고 있는 다음 질문'
  const ids = []
  await page.route('**/instructions', async (route) => {
    const payload = route.request().postDataJSON()
    ids.push(payload.id)
    assert.ok(payload.prompt === prompt)
    if (ids.length < 3)
      return route.fulfill({ status: ids.length === 1 ? 403 : 409, json: { code: 'denied' } })
    await route.continue()
  })
  await queue(env, prompt, draft)
  await expect(retry).toBeVisible()
  await expect(input).toHaveValue(draft)
  await expect(page.getByRole('log').getByText(prompt, { exact: true })).toHaveCount(1)
  await page.setViewportSize({ width: 600, height: 400 })
  await retry.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert')).toContainText('충돌')
  await expect(input).toHaveValue(draft)
  await page.context().setOffline(true)
  await expect(page.locator('.d-network.offline')).toHaveCount(1)
  await expect(retry).toBeDisabled()
  await page.context().setOffline(false)
  await expect(retry).toBeEnabled()
  assert.equal(ids.length, 2)
  await env.response(root + '/instructions', () => retry.click())
  await expect(retry).toHaveCount(0)
  await expect(page.locator('[data-result=board]')).toHaveCount(1)
  await expect(input).toHaveValue(draft)
  assert.equal(ids.length, 3)
  assert.equal(new Set(ids).size, 1)
  assert.equal((await api(root + '/board')).length, 1)
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await expect(retry).toHaveCount(0)
  assert.equal(ids.length, 3)
})

test('A failed instruction stays in its own area through reload and can be dismissed without sending', async (t) => {
  const companion = assistant(
    {},
    async () => null,
    async () => assert.fail('Unexpected decision')
  )
  const env = await desktop(t, undefined, { companion })
  const { page, button, field, dialog, response, root, active } = env
  await button('작업공간 추가').click()
  await field('작업공간 이름').fill('검토')
  const added = await response(root + '/areas', () =>
    dialog.getByRole('button', { name: '추가', exact: true }).click()
  )
  const area = await added.json()
  await expect(active).toHaveAttribute('data-area', area.id)
  const prompt = '검토할 자료를 알려 줘'
  let count = 0
  await page.route('**/instructions**', (route) => {
    count++
    assert.equal(new URL(route.request().url()).searchParams.get('area'), area.id)
    return route.fulfill({ status: 409, json: { code: 'conflict' } })
  })
  await queue(env, prompt)
  const retry = button('다시 보내기')
  await expect(retry).toBeVisible()
  await button('기본 작업공간').click()
  await expect(retry).toHaveCount(0)
  await expect(page.getByRole('log')).not.toContainText(prompt)
  await button('검토 작업공간').click()
  await expect(retry).toBeVisible()
  await page.reload()
  await expect(active).toHaveAttribute('data-area', area.id)
  await expect(retry).toBeVisible()
  await expect(page.getByRole('log')).toContainText(prompt)
  await expect(page.getByRole('log').locator('.d-message')).toHaveCount(1)
  await field('아이보에게 질문').fill('이어서 쓸 질문')
  await page.getByRole('alert').getByRole('button', { name: '닫기' }).click()
  await expect(retry).toHaveCount(0)
  await expect(page.getByRole('log')).not.toContainText(prompt)
  await expect(field('아이보에게 질문')).toHaveValue('이어서 쓸 질문')
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await expect(retry).toHaveCount(0)
  assert.equal(count, 1)
})

test('Core rejects a queued write for a new guest and restored membership alone cannot send it', async (t) => {
  const { page, field, button, api, active, response } = await memoDesktop(t, '검토 자료')
  const origin = new URL(page.url()).origin
  const owner = await request.newContext({ baseURL: origin, extraHTTPHeaders: { origin } })
  t.after(() => owner.dispose())
  const { user } = await api('/api/auth/me')
  const post = async (path, data) => {
    const result = await owner.post(path, { data })
    assert.equal(result.status(), 200)
    return result.json()
  }
  await post('/api/auth/register', {
    email: randomUUID() + '@example.invalid',
    password: randomUUID(),
    name: '관리자'
  })
  const [workspace] = await (await owner.get('/api/workspaces')).json()
  const ws = '/api/workspaces/' + workspace.id
  const project = await post(ws + '/projects', { name: '공동 작업', keyPrefix: 'TEAM' })
  const root = ws + '/projects/' + project.id
  const shared = origin + '/?workspace=' + workspace.id
  async function role(role) {
    const removed = await owner.delete(ws + '/members/' + user.id)
    assert.equal(removed.status(), 200)
    await post(ws + '/invites', { userId: user.id, role })
  }
  await post(ws + '/invites', { userId: user.id })
  await page.goto(shared)
  await expect(active).toHaveAttribute('data-project', project.id)
  await page.locator('.d-network.online').waitFor()
  const ids = []
  page.on('request', (req) => {
    if (req.url().endsWith('/instructions')) ids.push(req.postDataJSON().id)
  })
  const input = field('아이보에게 질문')
  const prompt = '메모: 검토 자료'
  await page.context().setOffline(true)
  await expect(page.locator('.d-network.offline')).toHaveCount(1)
  await input.fill(prompt)
  await input.press('Enter')
  await expect(page.locator('.d-network')).toContainText('대기 1')
  await page.goto('about:blank')
  await role('guest')
  await page.context().setOffline(false)
  const [denied] = await Promise.all([
    page.waitForResponse((r) => r.url() === origin + root + '/instructions'),
    page.goto(shared)
  ])
  assert.equal(denied.status(), 403)
  const retry = button('다시 보내기')
  await expect(retry).toBeDisabled()
  await button('지난 대화').click()
  await expect(page.getByRole('log')).toContainText(prompt)
  await page.goto(origin)
  await page.locator('.d-network.online').waitFor()
  await expect(retry).toHaveCount(0)
  await role('member')
  await page.goto(shared)
  await expect(retry).toBeEnabled()
  assert.equal(ids.length, 1)
  assert.equal((await api(root + '/board')).length, 0)
  await response(root + '/instructions', () => retry.click())
  await expect(retry).toHaveCount(0)
  assert.equal(ids.length, 2)
  assert.equal(ids[0], ids[1])
  assert.equal((await api(root + '/board')).length, 1)
})
