import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { wentAlong } from '../../../apps/core/src/arcadia/along.ts'
import { memoryOf } from '../../../apps/core/src/arcadia/vault.ts'
import { insertCard } from '../../../apps/core/src/desk/board.ts'
import { compose } from '../../../apps/core/src/desk/markdown.ts'
import { delta, event, usage } from '../../../apps/core/test/stand-in-endpoint.ts'
import { desktop } from './fixture.mjs'

// What a thing went by can be seen beside it and put right there (docs/policy.md, M8).

// No agent of this PC may answer for the test.
process.env.PATH = '/nonexistent'
process.env.HOME = '/nonexistent'

const pictures = process.env.AIBO_PICTURES
async function picture(page, name) {
  if (!pictures) return
  await mkdir(pictures, { recursive: true })
  await page.waitForTimeout(600)
  await page.screenshot({ path: join(pictures, name + '.png') })
}

/** Whoever talks asks for what stands in `wanted`, and whoever makes it answers as `made` says. */
function models() {
  const wanted = new Map()
  const made = new Map()
  const told = []
  async function answer(request, response) {
    const at = request.messages.findLastIndex((message) => message.role === 'user')
    const input = request.messages[at].content
    const [, title] = /App notice: you are the one at the desk now\. Make “(.+?)”/.exec(input) ?? []
    const round = request.messages.slice(at + 1).filter((message) => message.tool_calls).length
    if (title) {
      told.push({ title, input })
      response.setHeader('content-type', 'text/event-stream')
      const { calls = [], words } = made.get(title)
      const call = calls[round]
      if (call) {
        const [name, args] = call
        const one = { index: 0, id: randomUUID(), function: { name, arguments: JSON.stringify(args) } }
        response.write(delta({ tool_calls: [one] }))
        response.write(delta({}, 'tool_calls'))
      } else {
        response.write(delta({ content: words }))
        response.write(delta({}, 'stop'))
      }
      response.write(event({ choices: [], usage }))
      return void response.end('data: [DONE]\n\n')
    }
    const words = input.split('User: ').at(-1)
    const step = wanted.get(words)?.[round]
    return step ?? { text: '네.' }
  }
  return { answer, wanted, made, told }
}

async function scene(t, { pc } = {}) {
  const aibo = models()
  const env = await desktop(t, undefined, { aibo: aibo.answer, pc })
  const { page, ctx, api, root, response, active } = env
  await page.setViewportSize({ width: 1280, height: 800 })
  const { user } = await api('/api/auth/me')
  const [workspace] = await api('/api/workspaces')
  const actor = { user, workspaceId: workspace.id, role: 'owner' }
  const memory = memoryOf(ctx, actor)
  const projectId = root.split('/').at(-1)
  const vault = '/api/workspaces/' + workspace.id + '/arcadia/vault'
  const here = { id: projectId, name: '기록실' }
  const taste = async (title, body) =>
    (await memory.save({ title, kind: 'preference', body }, here)).memory
  const card = (title) => active.locator(`article[aria-label="${title}"]`)
  /** Asks for something to be made and waits until it lies there. */
  async function make(title, { kind = 'document', text = '첫 줄', by = '', calls } = {}) {
    const words =
      kind === 'view'
        ? `<view title="${title}" width="640">\n<p>${text}</p>\n</view>\n다 만들었어요.`
        : `<document title="${title}">\n${text}\n</document>\n다 썼어요.`
    aibo.made.set(title, { calls, words: (calls ? '적었어요.' : words) + ` <by>${by}</by>` })
    aibo.wanted.set(title + ' 만들어 줘', [
      { text: '네.', calls: [{ name: 'make', args: { title, kind } }] },
      { text: '…' }
    ])
    const request = await response(root + '/instructions', () =>
      page.evaluate(
        (detail) => dispatchEvent(new CustomEvent('aibo:say', { detail })),
        title + ' 만들어 줘'
      )
    )
    await request.json()
    if (!calls) await expect(card(title)).toBeVisible()
  }
  const sign = (scope, count = '\\d+') =>
    scope.getByRole('button', { name: new RegExp(`^기억 ${count}개를 (따랐어요|함께 전했어요)$`) })
  /** The sign of a card lies in a place the card keeps for it, outside of the card itself. */
  const onCard = async (title) =>
    active.locator(`[slot="along-${await card(title).getAttribute('data-card-id')}"]`)
  const panel = page.getByRole('dialog', { name: /^(따른|함께 전한) 기억$/ })
  const memoryLine = (title) => panel.getByRole('region', { name: title, exact: true })
  const idOf = (title) => card(title).getAttribute('data-card-id')
  const bodyOf = async (title) => (await memory.list()).find((m) => m.title === title)?.body.trim()
  const toast = page.locator('.d-toast')
  return {
    ...env,
    ...{ aibo, actor, memory, taste, make, card, sign, onCard, panel, memoryLine, idOf, bodyOf, toast },
    ...{ projectId, vault }
  }
}

const box = async (locator) => {
  await locator.evaluate((el) => Promise.allSettled(el.getAnimations().map((one) => one.finished)))
  const { x, y, width, height } = await locator.boundingBox()
  return { x, y, width, height, right: x + width, bottom: y + height }
}
const inside = (small, big) =>
  small.x >= big.x && small.y >= big.y && small.right <= big.right && small.bottom <= big.bottom
const apart = (a, b) => a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y
/** The title of a card, seen from the card. */
async function titled(card) {
  const [whole, title] = [await box(card), await box(card.locator('strong'))]
  return [title.x - whole.x, title.y - whole.y, title.height].map(Math.round)
}

test('M8: a document that was made has the sign on its card and in its tab, and nothing else says so', async (t) => {
  const { onCard, page, taste, make, card, sign, toast } = await scene(t)
  await taste('결정 먼저', '결정한 것부터 적는다.')
  await taste('짧게', '한 쪽을 넘기지 않는다.')
  // Nothing went by for this one.
  await make('빈 손')
  await expect(await onCard('빈 손')).toHaveCount(0)

  // The numbers are kept back until the card has been looked at without them.
  let release
  const held = new Promise((resolve) => (release = resolve))
  await page.route('**/arcadia/vault/along?*', async (route) => {
    await held
    await route.continue()
  })
  await make('모임', { by: 'm1 m2' })
  await expect(await onCard('모임')).toHaveCount(0)
  const [before, size] = [await titled(card('모임')), await box(card('모임'))]
  await picture(page, '01-card-before')
  release()
  const mark = await onCard('모임')
  await expect(mark).toBeVisible()
  await expect(mark).toHaveAccessibleName('기억 2개를 따랐어요')
  await expect(mark).toHaveAttribute('title', '기억 2개를 따랐어요')
  assert.deepEqual(await titled(card('모임')), before, 'the title stands where it stood')
  assert.deepEqual(await box(card('모임')), size, 'nothing has grown or moved')
  assert.deepEqual(before, await titled(card('빈 손')), 'also as on a card without anything')
  assert.ok((await box(mark)).width >= 28 && (await box(mark)).height >= 28)
  await expect(await onCard('빈 손')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(toast.filter({ hasText: '기억' })).toHaveCount(0)
  await expect(page.getByText(/기억 2개/)).toHaveCount(0)
  await picture(page, '02-card')

  await card('모임').getByRole('button', { name: '열기' }).click()
  const tab = page.locator('.dp-page:visible')
  await expect(sign(tab, 2)).toBeVisible()
  const heading = await box(tab.locator('.dp-heading'))
  const beside = await box(sign(tab, 2))
  assert.ok(beside.x >= heading.right, 'after the title')
  assert.ok(beside.y < heading.bottom && beside.bottom > heading.y, 'on its line')
  await picture(page, '03-tab')
})

test('M8: a press opens what it went by, a click changes the words, and the next document is told them', async (t) => {
  const { onCard, page, aibo, taste, make, card, sign, panel, memoryLine, bodyOf } = await scene(t)
  await taste('결정 먼저', '결정한 것부터 적는다.')
  await taste('짧게', '한 쪽을 넘기지 않는다.')
  await make('모임', { by: 'm1 m2' })
  const card2 = await box(card('모임'))
  await (await onCard('모임')).click()
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('따른 기억')
  await expect(memoryLine('결정 먼저')).toContainText('결정한 것부터 적는다.')
  await expect(memoryLine('짧게').getByRole('img', { name: '취향' })).toBeVisible()
  const whole = await box(panel)
  assert.ok(whole.width <= 340 && whole.x >= 0 && whole.y >= 0)
  assert.ok(whole.right <= 1620 && whole.bottom <= 920, 'inside the window')
  assert.deepEqual(await box(card('모임')), card2, 'the card was neither chosen nor carried')
  await expect(card('모임')).not.toHaveAttribute('data-selected')
  await picture(page, '04-open')

  await memoryLine('짧게').getByText('한 쪽을 넘기지 않는다.').click()
  const field = memoryLine('짧게').getByRole('textbox', { name: '기억 내용' })
  await expect(field).toHaveValue('한 쪽을 넘기지 않는다.')
  await expect(field).toBeFocused()
  await picture(page, '05-writing')
  await field.fill('두 쪽까지 괜찮다.')
  await panel.getByRole('heading', { level: 2 }).click()
  await expect.poll(() => bodyOf('짧게')).toBe('두 쪽까지 괜찮다.')
  await expect(memoryLine('짧게')).toContainText('두 쪽까지 괜찮다.')

  // A click elsewhere closes it, also in the middle of writing, and keeps the words.
  await memoryLine('짧게').getByText('두 쪽까지 괜찮다.').click()
  await field.fill('세 쪽까지 괜찮다.')
  await page.mouse.click(700, 700)
  await expect(panel).toHaveCount(0)
  await expect.poll(() => bodyOf('짧게')).toBe('세 쪽까지 괜찮다.')

  await make('다음 모임', { by: 'm1' })
  const { input } = aibo.told.find((one) => one.title === '다음 모임')
  assert.match(input, /세 쪽까지 괜찮다\./)
  assert.doesNotMatch(input, /한 쪽을 넘기지/)
})

test('M8: forget and take it back, a wrong guess, a correction not meant so, and then the sign is gone', async (t) => {
  const env = await scene(t)
  const {
    onCard,
    page,
    api,
    root,
    taste,
    memory,
    make,
    card,
    sign,
    panel,
    memoryLine,
    toast,
    idOf,
    ctx
  } = env
  await make('첫 문서', { text: '# 결론\n\n달빛으로 갑니다.\n\n길게 풀어 쓴 머리말' })
  const first = await idOf('첫 문서')
  const made = join(memory.root, '..', 'made', first + '.json')
  await expect.poll(() => readFile(made, 'utf8').catch(() => '')).not.toBe('')
  const documents = root + '/documents/' + first
  const { revision, title } = await api(documents)
  const { snapshot, plainText } = compose('# 결론\n\n달빛으로 갑니다.\n\n사람이 넣은 줄', title)
  await api(documents, { revision, snapshot, plainText }, 'PUT')

  await taste('결정 먼저', '결정한 것부터 적는다.')
  await memory.guess({ title: '표 좋아함', kind: 'preference', body: '표를 좋아한다.' }, undefined, [
    '2026-12-01 09:00 첫째',
    '2026-12-02 09:00 둘째',
    '2026-12-03 09:00 셋째'
  ])
  await make('둘째 문서', { by: 'm1 m2 c1' })
  await (await onCard('둘째 문서')).click()
  await expect(memoryLine('표 좋아함')).toContainText('짐작')
  await expect(panel).toContainText('‘첫 문서’에서 고친 부분')
  await expect(panel).toContainText('사람이 넣은 줄')
  await picture(page, '06-everything')

  await memoryLine('결정 먼저').getByRole('button', { name: '잊기', exact: true }).click()
  await expect(memoryLine('결정 먼저')).toHaveCount(0)
  await expect(await onCard('둘째 문서')).toHaveAccessibleName(/2개/)
  await expect(toast).toContainText('‘결정 먼저’ 잊었어요.')
  await picture(page, '07-forgotten')
  await toast.getByRole('button', { name: '실행 취소', exact: true }).click()
  await expect(memoryLine('결정 먼저')).toBeVisible()
  await expect(await onCard('둘째 문서')).toHaveAccessibleName(/3개/)

  await memoryLine('표 좋아함').getByRole('button', { name: '아니에요' }).click()
  await expect(memoryLine('표 좋아함')).toHaveCount(0)
  await expect(toast.filter({ hasText: '‘표 좋아함’ 다시 짐작하지 않을게요.' })).toBeVisible()

  await panel.getByRole('button', { name: '그런 뜻이 아니에요' }).click()
  await expect(panel).not.toContainText('사람이 넣은 줄')
  await expect(await onCard('둘째 문서')).toHaveAccessibleName(/1개/)
  assert.deepEqual((await wentAlong(ctx, env.actor).of(await idOf('둘째 문서'))).corrected, [])

  await memoryLine('결정 먼저').getByRole('button', { name: '잊기', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect(await onCard('둘째 문서')).toHaveCount(0)
  await expect(card('둘째 문서')).toBeFocused()
})

test('M8: everything is done by keyboard alone, and the keyboard is back where it was', async (t) => {
  const { page, taste, make, card, onCard, panel, memoryLine, bodyOf } = await scene(t)
  await taste('짧게', '짧게 쓴다.')
  await make('모임', { by: 'm1' })
  const mark = await onCard('모임')
  await expect(mark).toBeVisible()
  await card('모임').focus()
  for (let i = 0; i < 4 && !(await mark.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Tab')
  await expect(mark).toBeFocused()
  await picture(page, '08-focus')
  // A key that would remove a card leaves it alone here.
  await page.keyboard.press('Delete')
  await expect(card('모임')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(panel).toBeFocused()
  const words = memoryLine('짧게').getByRole('button', { name: '짧게 쓴다.' })
  for (let i = 0; i < 3 && !(await words.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Tab')
  await expect(words).toBeFocused()
  // The keyboard stays inside.
  await page.keyboard.press('Tab')
  await expect(memoryLine('짧게').getByRole('button', { name: '잊기' })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  const field = panel.getByRole('textbox', { name: '기억 내용' })
  await expect(field).toBeFocused()
  await page.keyboard.type(' 그만')
  await page.keyboard.press('Escape')
  await expect(panel).toBeFocused()
  await expect(memoryLine('짧게')).not.toContainText('그만')
  await page.waitForTimeout(500)
  assert.equal(await bodyOf('짧게'), '짧게 쓴다.')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.keyboard.type(' 표는 하나만.')
  await page.keyboard.press('Control+Enter')
  await expect.poll(() => bodyOf('짧게')).toBe('짧게 쓴다. 표는 하나만.')
  await expect(panel).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(mark).toBeFocused()
})

test('M8: a change from another window shows, and what is being written in the field stays', async (t) => {
  const { onCard, api, taste, make, card, sign, panel, memoryLine, vault } = await scene(t)
  await taste('결정 먼저', '결정부터.')
  await taste('짧게', '짧게 쓴다.')
  await make('모임', { by: 'm1 m2' })
  await (await onCard('모임')).click()
  await memoryLine('짧게').getByText('짧게 쓴다.').click()
  const field = panel.getByRole('textbox', { name: '기억 내용' })
  await field.fill('내가 쓰는 중')
  await api(vault + '/note', { title: '결정 먼저', body: '밖에서 고친 말.' }, 'PUT')
  await expect(memoryLine('결정 먼저')).toContainText('밖에서 고친 말.')
  await api(vault + '/note', { title: '짧게', body: '밖에서 고친 짧은 말.' }, 'PUT')
  await api(vault + '/archive', { title: '결정 먼저' })
  await expect(memoryLine('결정 먼저')).toHaveCount(0)
  await expect(field).toHaveValue('내가 쓰는 중')
  await expect(field).toBeFocused()
  await field.press('Escape')
  await expect(memoryLine('짧게')).toContainText('밖에서 고친 짧은 말.')

  // Words that were opened and left as they were take back nothing that came in meanwhile.
  await memoryLine('짧게').getByText('밖에서 고친 짧은 말.').click()
  await api(vault + '/note', { title: '짧게', body: '더 새 말.' }, 'PUT')
  await expect(await onCard('모임')).toHaveAccessibleName(/1개/)
  await panel.getByRole('heading', { level: 2 }).click()
  await expect(memoryLine('짧게')).toContainText('더 새 말.')
})

test('M8: a long title on a narrow card ends before the sign, as in its tab', async (t) => {
  const { onCard, page, api, root, taste, make, card, sign, idOf } = await scene(t)
  await taste('짧게', '짧게 쓴다.')
  const long = '결제 업무를 새로 맡는 사람에게 넘겨주는 긴 인수인계 문서의 아주 긴 제목'
  await make(long, { by: 'm1' })
  await expect(await onCard(long)).toBeVisible()
  const id = await idOf(long)
  const [placed] = (await api(root + '/board')).filter((one) => one.id === id)
  await api(root + '/board/' + id, { ...placed, width: 210 }, 'PUT')
  await expect(card(long)).toHaveCSS('width', '210px')
  const mark = await onCard(long)
  const [whole, title, small] = [
    await box(card(long)),
    await box(card(long).locator('strong')),
    await box(mark)
  ]
  assert.ok(title.right <= small.x, 'the title is cut off before the sign')
  assert.ok(inside(small, whole))
  await card(long).hover()
  const remove = card(long).locator('[data-action="remove"]')
  assert.ok(apart(await box(remove), await box(mark)))
  assert.ok((await box(card(long).locator('strong'))).right <= (await box(remove)).x)
  await picture(page, '09-narrow')

  await card(long).getByRole('button', { name: '열기' }).click()
  const tab = page.locator('.dp-page:visible')
  await expect(sign(tab)).toBeVisible()
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 800 })
    const [heading, beside, page2] = [
      await box(tab.locator('.dp-heading')),
      await box(sign(tab)),
      await box(tab)
    ]
    assert.ok(heading.right <= beside.x, 'at ' + width)
    assert.ok(inside(beside, page2), 'whole at ' + width)
    await picture(page, '10-tab-long-' + width)
  }
})

test('M8: a view has it on its card and at full size, and an issue in its title line', async (t) => {
  const { onCard, page, taste, make, card, sign, panel } = await scene(t, { pc: true })
  await taste('짧게', '짧게 쓴다.')
  await make('진행판', { kind: 'view', by: 'm1' })
  // A view is looked at before it counts as finished.
  await expect(await onCard('진행판')).toHaveAccessibleName(/1개/, { timeout: 20000 })
  await picture(page, '11-view-card')
  await card('진행판').getByRole('button', { name: '크게 보기' }).click()
  const large = page.getByRole('region', { name: '진행판' })
  await expect(sign(large, 1)).toBeVisible()
  await sign(large).click()
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(large, 'only what it went by has closed').toBeVisible()
  await picture(page, '12-view-large')
  await page.getByRole('button', { name: '캔버스로 돌아가기' }).click()

  await make('할 일', {
    kind: 'issues',
    calls: [['write_issues', { issues: [{ title: '우유 사기' }] }]],
    by: 'm1'
  })
  await page.getByTitle('이슈', { exact: true }).click()
  await page
    .getByRole('button', { name: /우유 사기/ })
    .first()
    .click()
  const detail = page.getByRole('complementary', { name: '이슈 상세' })
  await expect(sign(detail, 1)).toBeVisible()
  await picture(page, '13-issue')
  const [heading, beside] = [
    await box(detail.getByRole('heading', { name: '우유 사기' })),
    await box(sign(detail))
  ]
  assert.ok(heading.right <= beside.x && beside.y < heading.bottom && beside.bottom > heading.y)
  await sign(detail).click()
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detail, 'the issue stays open').toBeVisible()
  await expect(sign(detail)).toBeFocused()
})

test('M8: a session says what was passed on, in its tab and on its card', async (t) => {
  const env = await scene(t)
  const { onCard, page, api, ws, actor, ctx, taste, projectId, sign, panel, card, tab, active, root } =
    env
  const { id: kept } = await taste('짧게', '짧게 쓴다.')
  const id = randomUUID()
  await wentAlong(ctx, actor).keep(id, {
    project: projectId,
    handed: true,
    memories: [kept],
    corrected: []
  })
  const session = {
    id,
    projectId,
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
  await page.route(
    (url) => url.pathname.startsWith(ws + '/sessions'),
    (route) =>
      route.fulfill({
        json: new URL(route.request().url()).pathname === ws + '/sessions' ? [session] : {}
      })
  )
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return
      document.documentElement.dataset.aiboEdition = 'local'
      observer.disconnect()
    })
    observer.observe(document, { childList: true })
    window.aiboTerminal = {
      watch: () => () => {},
      open(target, cols, rows, receive) {
        receive({ type: 'ready' })
        return { write() {}, resize() {}, ack() {}, close() {} }
      }
    }
  })
  const lies = { x: 40, y: 40, width: 460, height: 300, personal: true }
  const payload = { refType: 'window', window: 'session', refId: id, title: session.title }
  await insertCard(ctx.db, actor, projectId, { cardType: 'live_ref', payload, ...lies })
  await page.reload()
  await tab('보드').waitFor()
  const mark = await onCard(session.title)
  await expect(mark).toHaveAccessibleName('기억 1개를 함께 전했어요')
  await picture(page, '14-session-card')
  await mark.click()
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('함께 전한 기억')
  await page.keyboard.press('Escape')

  await page.locator('.d-rail').getByTestId('session').filter({ hasText: session.title }).click()
  const terminal = active.locator('.d-local-terminal:visible')
  await expect(sign(terminal, 1)).toBeVisible()
  await picture(page, '15-session-tab')
  await sign(terminal).click()
  await expect(panel).toBeVisible()
  await picture(page, '16-session-open')
  // Its tab is left, and it goes with it.
  await tab('보드').click()
  await expect(panel).toHaveCount(0)
})
