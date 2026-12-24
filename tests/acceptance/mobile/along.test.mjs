import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { wentAlong } from '../../../apps/core/src/arcadia/along.ts'
import { deeds } from '../../../apps/core/src/arcadia/deeds.ts'
import { memoryOf } from '../../../apps/core/src/arcadia/vault.ts'
import { insertCard } from '../../../apps/core/src/desk/board.ts'
import { compose } from '../../../apps/core/src/desk/markdown.ts'
import { pc } from './fixture.mjs'

// What a thing went by can be seen on the phone as well, and put right there (docs/policy.md, M8).

const pictures = process.env.AIBO_PICTURES
async function picture(page, name) {
  if (!pictures) return
  await mkdir(pictures, { recursive: true })
  // Sheets and lines slide in.
  await page.waitForTimeout(600)
  await page.screenshot({ path: join(pictures, name + '.png') })
}

const long = '결제 업무를 새로 맡는 사람에게 넘겨주는 긴 인수인계 문서'

async function scene(t, size = { width: 390, height: 844 }) {
  const it = await pc(t)
  const { owner, ctx, w, p, project } = it
  const { user } = await owner.api('/api/auth/me')
  const actor = { user, workspaceId: w, role: 'owner', deviceId: owner.deviceId }
  const memory = memoryOf(ctx, actor)
  const here = { id: p, name: '드래곤' }
  const taste = async (title, body) =>
    (await memory.save({ title, kind: 'preference', body }, here)).memory
  const went = (id, more) =>
    wentAlong(ctx, actor).keep(id, { project: p, memories: [], corrected: [], ...more })
  const write = (title) => owner.api(project + '/documents', 'POST', { title, initialText: '첫 줄' })
  const bodyOf = async (title) => (await memory.list()).find((m) => m.title === title)?.body.trim()
  const phone = await it.phone({ size })
  const { page, button } = phone
  const sign = page.locator('.along-sign')
  const panel = page.getByRole('dialog', { name: /^(따른|함께 전한) 기억$/ })
  const line = (title) => panel.getByRole('region', { name: title, exact: true })
  const toast = page.locator('.toast')
  const open = async () => {
    await page.goto(await it.key())
    await expect(page.getByRole('textbox', { name: /에게 말하기/ })).toBeVisible()
  }
  const paper = async (title) => {
    await button('프로젝트').tap()
    await page.getByRole('button', { name: new RegExp(title) }).tap()
    await expect(page.locator('.sheet .paper h1')).toHaveText(title)
  }
  return {
    ...it,
    ...phone,
    ...{ actor, memory, taste, went, write, bodyOf, sign, panel, line, toast, open, paper }
  }
}

const box = async (locator) => {
  await locator.evaluate((el) => Promise.allSettled(el.getAnimations().map((one) => one.finished)))
  const { x, y, width, height } = await locator.boundingBox()
  return { x, y, width, height, right: x + width, bottom: y + height }
}

test(
  'M8: on the phone a document has it beside its title, and a sheet puts it right',
  { timeout: 120000 },
  async (t) => {
    const it = await scene(t, { width: 360, height: 640 })
    const { page, taste, went, write, bodyOf, sign, panel, line, open, paper } = it
    const first = await taste('결정 먼저', '결정한 것부터 적는다.')
    const second = await taste('짧게', '한 쪽을 넘기지 않는다.')
    const { id } = await write(long)
    await went(id, { memories: [first.id, second.id] })

    // The numbers are kept back until the title has been looked at without them.
    let release
    const held = new Promise((resolve) => (release = resolve))
    await page.route('**/arcadia/vault/along?*', async (route) => {
      await held
      await route.continue()
    })
    await open()
    await paper(long)
    const heading = page.locator('.sheet .paper h1')
    await expect(sign).toHaveCount(0)
    // Where it stands within its page, which may still be sliding in.
    const placed = () =>
      heading.evaluate((el) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight])
    const before = await placed()
    release()
    await expect(sign).toHaveAccessibleName('기억 2개를 따랐어요')
    assert.deepEqual(await placed(), before, 'the title has not moved')
    // Measured as laid out, since the page may still be growing into place.
    const [width, height] = await sign.evaluate((el) => [el.offsetWidth, el.offsetHeight])
    assert.ok(width >= 44 && height >= 44, 'large enough for a finger')
    const small = await box(sign)
    assert.ok(
      (await box(heading)).right <= small.x && small.right <= 360,
      'after the title, inside the screen'
    )
    await picture(page, 'phone-360-paper')

    await sign.tap()
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText('따른 기억')
    const sheet = await box(panel)
    assert.ok(sheet.x >= 0 && sheet.y >= 0 && sheet.right <= 360 && sheet.bottom <= 640, 'it fits')
    for (const name of ['닫기', '잊기']) {
      const target = await box(panel.getByRole('button', { name }).first())
      assert.ok(target.width >= 44 && target.height >= 44, name)
    }
    await picture(page, 'phone-360-open')
    await line('짧게').getByText('한 쪽을 넘기지 않는다.').tap()
    const field = panel.getByRole('textbox', { name: '기억 내용' })
    await expect(field).toBeFocused()
    await field.fill('두 쪽까지 괜찮다.')
    await picture(page, 'phone-360-writing')
    await panel.getByRole('heading', { level: 2 }).tap()
    await expect.poll(() => bodyOf('짧게')).toBe('두 쪽까지 괜찮다.')
    await expect(line('짧게')).toContainText('두 쪽까지 괜찮다.')
    await panel.getByRole('button', { name: '닫기' }).tap()
    await expect(panel).toHaveCount(0)
    await expect(sign).toBeFocused()
    // A touch beside the sheet closes it too, and opens nothing that lay there.
    await sign.tap()
    await expect(panel).toBeVisible()
    await page.touchscreen.tap(180, 40)
    await expect(panel).toHaveCount(0)
    await expect(heading).toBeVisible()
  }
)

test(
  'M8: on the phone too it is forgotten and taken back, until the sign is gone',
  { timeout: 120000 },
  async (t) => {
    const it = await scene(t)
    const { page, ctx, actor, owner, project, memory, taste, went, write, sign, panel, line, toast } = it
    const { id: source } = await write('첫 문서')
    await deeds(ctx, actor).leave(source)
    const documents = project + '/documents/' + source
    const { revision, title } = await owner.api(documents)
    const { snapshot, plainText } = compose('사람이 넣은 줄', title)
    await owner.api(documents, 'PUT', { revision, snapshot, plainText })
    await deeds(ctx, actor).look(source)
    const liked = await taste('결정 먼저', '결정한 것부터 적는다.')
    await memory.guess({ title: '표 좋아함', kind: 'preference', body: '표를 좋아한다.' }, undefined, [
      '2026-12-01 09:00 첫째',
      '2026-12-02 09:00 둘째',
      '2026-12-03 09:00 셋째'
    ])
    const guessed = (await memory.list()).find((m) => m.title === '표 좋아함')
    const { id } = await write('둘째 문서')
    await went(id, { memories: [liked.id, guessed.id], corrected: [source] })
    await it.open()
    await it.paper('둘째 문서')
    await expect(sign).toHaveAccessibleName('기억 3개를 따랐어요')
    await sign.tap()
    await expect(panel).toContainText('‘첫 문서’에서 고친 부분')
    await picture(page, 'phone-390-everything')

    await line('결정 먼저').getByRole('button', { name: '잊기' }).tap()
    await expect(line('결정 먼저')).toHaveCount(0)
    await expect(toast).toContainText('잊었어요.')
    await picture(page, 'phone-390-forgotten')
    await toast.getByRole('button', { name: '되돌리기' }).tap()
    await expect(line('결정 먼저')).toBeVisible()

    await line('표 좋아함').getByRole('button', { name: '아니에요' }).tap()
    await expect(line('표 좋아함')).toHaveCount(0)
    await expect(toast).toContainText('다시 짐작하지 않을게요.')
    await panel.getByRole('button', { name: '그런 뜻이 아니에요' }).tap()
    await expect(panel).not.toContainText('사람이 넣은 줄')
    await line('결정 먼저').getByRole('button', { name: '잊기' }).tap()
    await expect(panel).toHaveCount(0)
    await expect(sign).toHaveCount(0)
  }
)

test('M8: on the phone a view, an issue and a session have it too', { timeout: 120000 }, async (t) => {
  const it = await scene(t)
  const { page, button, ctx, actor, owner, project, base, p, taste, went, sign, panel, open } = it
  const { id: liked } = await taste('짧게', '짧게 쓴다.')
  const issue = await owner.api(project + '/issues', 'POST', { title: '우유 사기' })
  await went(issue.id, { memories: [liked] })
  const view = await insertCard(ctx.db, actor, p, {
    cardType: 'artifact',
    payload: { artifactType: 'view', title: '진행판', view: 1 }
  })
  await went(view.id, { memories: [liked] })
  const session = {
    id: randomUUID(),
    projectId: p,
    areaId: 'main',
    agent: 'claude',
    title: '로그인 고치기',
    named: true,
    state: 'working',
    parts: [],
    alive: true,
    open: false,
    startedAt: new Date().toISOString(),
    changedAt: new Date().toISOString()
  }
  await went(session.id, { handed: true, memories: [liked] })
  await page.route(
    (url) => url.pathname === base + '/sessions',
    (route) => route.fulfill({ json: [session] })
  )
  await page.routeWebSocket(/\/sessions\/[^/]+\/live/, (socket) =>
    socket.send(JSON.stringify({ type: 'ready' }))
  )
  await open()

  await button('프로젝트').tap()
  await page.getByRole('button', { name: /진행판/ }).tap()
  const full = page.getByRole('region', { name: '진행판' })
  await expect(full.locator('.along-sign')).toHaveAccessibleName('기억 1개를 따랐어요')
  await picture(page, 'phone-390-view')
  await full.getByRole('button', { name: '닫기' }).tap()

  await button('이슈').tap()
  await page.locator('.item-main', { hasText: '우유 사기' }).tap()
  const title = page.getByRole('textbox', { name: '이슈 제목' })
  await expect(title).toHaveValue('우유 사기')
  await expect(sign).toHaveAccessibleName('기억 1개를 따랐어요')
  assert.ok((await box(title)).right <= (await box(sign)).x)
  await picture(page, 'phone-390-issue')

  await button(/^작업/).tap()
  await page
    .getByRole('button', { name: /로그인 고치기/ })
    .first()
    .tap()
  const terminal = page.locator('.terminal')
  await expect(terminal.locator('.along-sign')).toHaveAccessibleName('기억 1개를 함께 전했어요')
  await picture(page, 'phone-390-session')
  await terminal.locator('.along-sign').tap()
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('함께 전한 기억')
  const sheet = await box(panel)
  assert.ok(sheet.bottom <= 844 && sheet.width === 390)
  await picture(page, 'phone-390-session-open')
})
