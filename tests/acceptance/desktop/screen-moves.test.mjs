import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { createAnchor } from '../../../apps/core/src/desk/tabs.ts'
import { desktop } from './fixture.mjs'

const login = '로그인 문제'
const see = (thing) => [{ calls: [{ name: 'open', args: { thing } }] }, { text: '보여 드렸어요.' }]
const issue = (title) => ({ name: 'write_issues', args: { issues: [{ title }] } })
const make = [{ calls: [issue('담당 정리')] }, { text: '만들었어요.' }]

/** A project with the login issue in it, and an agent that answers with `turns`. */
async function scene(t, turns) {
  const aibo = []
  const env = await desktop(t, undefined, { aibo })
  const { page, api, root, response, button } = env
  const asked = await api(root + '/issues', { title: login })
  aibo.push(...turns)
  // Said, not typed: the keyboard stays where it is.
  const say = (text) =>
    response(root + '/instructions', () =>
      page.evaluate((detail) => dispatchEvent(new CustomEvent('aibo:say', { detail })), text)
    )
  const answered = async (request) => {
    await (await request).json()
    await expect(page.getByRole('status', { name: '생각하고 있어요' })).toHaveCount(0)
  }
  return {
    ...env,
    issue: asked,
    say,
    answered,
    ask: async (text) => answered(say(text)),
    back: button('돌아가기'),
    shown: page.locator('.d-global:visible .pl-detail'),
    moved: page.locator('.d-global'),
    link: page.locator('[data-result]')
  }
}

const caret = () => {
  const selection = getSelection()
  const at = (node, offset) => node?.textContent.slice(0, offset).slice(-30)
  return {
    chosen: selection.toString(),
    before: at(selection.anchorNode, selection.anchorOffset),
    editing: !!document.activeElement?.closest('.dp-page')
  }
}

const lines = Array.from({ length: 30 }, (_, i) => i + 1 + '번째 줄을 씁니다.')

/** A long document, written by hand, with a few letters chosen in the middle of it. */
async function writing(env) {
  const { page, api, root, response, button, field } = env
  await page.setViewportSize({ width: 1200, height: 560 })
  const made = await response(root + '/documents', () => button('새 문서').click())
  const { id } = await made.json()
  const editor = page.locator('.dp-page:visible')
  await expect(field('문서 제목')).toBeVisible({ timeout: 15_000 })
  await field('문서 제목').fill('작업 노트')
  await field('문서 제목').press('Enter')
  for (const line of lines) {
    await page.keyboard.insertText(line)
    await page.keyboard.press('Enter')
  }
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowUp')
  await page.keyboard.press('End')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft')
  const scroller = editor.locator('.affine-page-viewport')
  const place = async () => ({
    tab: await page.getByRole('tab', { selected: true }).textContent(),
    document: await page.locator('.dp-shell:visible').getAttribute('data-active-document'),
    scroll: await scroller.evaluate((el) => el.scrollTop),
    ...(await page.evaluate(caret))
  })
  const before = await place()
  assert.ok(before.scroll > 0, 'The document is long enough to have a place')
  assert.equal(before.chosen.length, 3)
  const written = async () => (await api(root + '/documents/' + id)).plainText
  const intact = async (more = '') => {
    await expect(editor.locator('.dp-saved')).toHaveText('저장됨')
    const text = await written()
    for (const line of lines) assert.ok(text.includes(line.slice(0, -3)), line)
    assert.ok(text.includes(more))
  }
  return { editor, id, place, before, intact }
}

test('V2 · writing in a document: what is made waits, and not a letter is lost', async (t) => {
  const env = await scene(t, make)
  const { page, ask, moved, back, link } = env
  const { place, before, intact } = await writing(env)
  await ask('누가 무엇을 맡는지 정리해 줘')
  await expect(link.first()).toBeVisible()
  await expect(moved).toHaveCount(0)
  await expect(back).toHaveCount(0)
  assert.deepEqual(await place(), before)
  await page.keyboard.type('이어')
  await intact('이어')
})

test('V1 V5 · writing in a document: what is asked for comes up, and one press leads back to the cursor', async (t) => {
  const env = await scene(t, see('DOC-1'))
  const { page, ask, shown, moved, back, issue } = env
  const { place, before, intact } = await writing(env)
  await ask('로그인 문제 보여 줘')
  await expect(shown).toHaveAttribute('data-aibo-issue', issue.id)
  await back.click()
  await expect(moved).toHaveCount(0)
  await expect(back).toHaveCount(0)
  await expect.poll(place).toEqual(before)
  await page.keyboard.type('고침')
  await intact('고침')
})

test('V5 · another document takes the place of this one, and the way back puts both cursor and scroll back', async (t) => {
  const env = await scene(t, see('다른 문서'))
  const { page, api, root, ask, back, button } = env
  const other = await api(root + '/documents', { title: '다른 문서' })
  const { place, before, intact } = await writing(env)
  await ask('다른 문서 보여 줘')
  await expect(page.locator('.dp-shell:visible')).toHaveAttribute('data-active-document', other.id)
  await expect(button('돌아가기')).toBeVisible()
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(back).toHaveCount(0)
  await expect.poll(place, { timeout: 15_000 }).toEqual(before)
  await intact()
})

test('V4 · whoever goes on writing after asking keeps the screen, also when letters come without a key', async (t) => {
  let answer
  const written = new Promise((resolve) => (answer = resolve))
  const [open, done] = see('DOC-1')
  const env = await scene(t, [() => written.then(() => open), done])
  const { page, say, answered, moved, back, link } = env
  const { intact } = await writing(env)
  const request = say('로그인 문제 보여 줘')
  await expect(page.getByRole('status', { name: '생각하고 있어요' })).toBeVisible()
  // Dictation and the panel for symbols of the system press no key.
  await page.keyboard.insertText('이어')
  answer()
  await answered(request)
  await expect(link.first()).toBeVisible()
  await expect(moved).toHaveCount(0)
  await expect(back).toHaveCount(0)
  await page.keyboard.insertText('서')
  await intact('이어서')
})

test('V4 · a tab waits beside Aibo like anything else that was asked for', async (t) => {
  let answer
  const looked = new Promise((resolve) => (answer = resolve))
  const shell = { id: randomUUID(), kind: 'terminal', title: '서버 창', resourceId: randomUUID() }
  const [open, done] = see(shell.id)
  const env = await scene(t, [() => looked.then(() => open), done])
  const { page, api, root, say, answered, link, back, tab } = env
  const space = await api(root + '/tabs')
  await api(root + '/tabs', { ...space, tabs: [...space.tabs, shell] }, 'PUT')
  await page.reload()
  await expect(tab('서버 창')).toBeVisible()
  const { intact } = await writing(env)
  const request = say('서버 창 보여 줘')
  await expect(page.getByRole('status', { name: '생각하고 있어요' })).toBeVisible()
  await page.keyboard.insertText('이어서')
  answer()
  await answered(request)
  await expect(link).toHaveText('서버 창')
  await expect(tab('서버 창')).toHaveAttribute('aria-selected', 'false')
  await expect(back).toHaveCount(0)
  await intact('이어서')
  await link.click()
  await expect(tab('서버 창')).toHaveAttribute('aria-selected', 'true')
})

test('V4 · whoever goes on in a web page after asking keeps the screen', async (t) => {
  let answer
  const looked = new Promise((resolve) => (answer = resolve))
  const [open, done] = see('DOC-1')
  const { page, say, answered, moved, link } = await scene(t, [() => looked.then(() => open), done])
  const request = say('로그인 문제 보여 줘')
  await expect(page.getByRole('status', { name: '생각하고 있어요' })).toBeVisible()
  // A page in a tab is drawn beside the app, which only hears from Electron that somebody is at it.
  await page.evaluate(() => document.dispatchEvent(new Event('aibo:touched')))
  answer()
  await answered(request)
  await expect(link.first()).toBeVisible()
  await expect(moved).toHaveCount(0)
})

test('V1 · a letter being composed is finished before the screen changes, and it is there afterwards', async (t) => {
  const env = await scene(t, see('DOC-1'))
  const { page, say, answered, moved, shown, back } = env
  const { intact, editor } = await writing(env)
  await page.keyboard.press('ArrowRight')
  const keys = await page.context().newCDPSession(page)
  const compose = (text) =>
    keys.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 })
  await compose('ㅎ')
  await answered(say('로그인 문제 보여 줘'))
  await expect(moved).toHaveCount(0)
  await compose('하')
  await compose('한')
  await expect(editor).toBeVisible()
  await keys.send('Input.insertText', { text: '한' })
  await expect(shown).toBeVisible()
  await back.click()
  await intact('한')
})

/** A card held by the pointer on an enlarged canvas. */
async function dragging(env) {
  const { page, note, button, active, api, root } = env
  const card = await note('담당표', '누가 무엇을 맡는지')
  await button('크게').click()
  const held = active.locator('[data-card-id="' + card.id + '"]')
  const box = await held.boundingBox()
  const from = { x: box.x + box.width / 2, y: box.y + 16 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 90, from.y + 60, { steps: 6 })
  const lying = async () => (await api(root + '/board')).find((row) => row.id === card.id)
  const drop = async () => {
    await page.mouse.up()
    await expect.poll(async () => (await lying()).x).toBeGreaterThan(card.x + 20)
  }
  const look = async () => ({
    scale: await button('원래 크기').textContent(),
    card: await held.boundingBox()
  })
  return { held, drop, look }
}

test('V1 V5 · a card is dragged: what is asked for comes after it was let go', async (t) => {
  const env = await scene(t, see('DOC-1'))
  const { say, answered, moved, shown, back } = env
  const { drop, look } = await dragging(env)
  await answered(say('로그인 문제 보여 줘'))
  await expect(moved).toHaveCount(0)
  await drop()
  await expect(shown).toBeVisible()
  const before = await (async () => {
    await back.click()
    await expect(moved).toHaveCount(0)
    return look()
  })()
  assert.equal(before.scale, '120%')
})

test('V2 · a card is dragged: what is made waits, and the drag ends where it was let go', async (t) => {
  const env = await scene(t, make)
  const { ask, moved, back, link } = env
  const { drop, held } = await dragging(env)
  await ask('담당을 정리해 줘')
  await drop()
  await expect(held).toBeVisible()
  await expect(link.first()).toBeVisible()
  await expect(moved).toHaveCount(0)
  await expect(back).toHaveCount(0)
})

/** A shell of this PC, played, with a line half typed. */
async function typing(env) {
  const { page, api, root, tab } = env
  let sent = ''
  await page.exposeFunction('recordWrite', (data) => (sent += data))
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.documentElement) return
      document.documentElement.dataset.aiboEdition = 'local'
      observer.disconnect()
    }).observe(document, { childList: true })
    const context = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      return kind === 'webgl2' ? null : context.call(this, kind, ...rest)
    }
    window.aiboTerminal = {
      open(target, cols, rows, receive) {
        receive({ type: 'ready' })
        receive({ type: 'data', data: 'ready>' })
        return {
          write(data) {
            window.recordWrite(data)
            receive({ type: 'data', data })
          },
          resize() {},
          ack() {},
          close() {}
        }
      }
    }
  })
  const space = await api(root + '/tabs')
  const shell = { id: randomUUID(), kind: 'terminal', title: '터미널', launch: { agent: 'shell' } }
  await api(root + '/tabs', { ...space, tabs: [...space.tabs, shell], activeTabId: shell.id }, 'PUT')
  await page.reload()
  const screen = page.locator('.xterm-rows')
  await expect(screen).toContainText('ready>')
  await page.locator('.xterm-screen').click()
  await page.keyboard.type('echo half')
  const still = async () => {
    await expect(tab('터미널')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.type(' done')
    await expect.poll(() => sent).toBe('echo half done')
  }
  return { still }
}

test('V2 · a line is typed in a terminal: what is made waits', async (t) => {
  const env = await scene(t, make)
  const { ask, moved, back } = env
  const { still } = await typing(env)
  await ask('담당을 정리해 줘')
  await expect(moved).toHaveCount(0)
  await expect(back).toHaveCount(0)
  await still()
})

test('V1 V5 · a line is typed in a terminal: what is asked for comes up, and back the line goes on', async (t) => {
  const env = await scene(t, see('DOC-1'))
  const { ask, shown, back, moved } = env
  const { still } = await typing(env)
  await ask('로그인 문제 보여 줘')
  await expect(shown).toBeVisible()
  await back.click()
  await expect(moved).toHaveCount(0)
  await still()
})

/** A comment being written at an issue, with a word chosen in it. */
async function commenting(env) {
  const { page, api, root, field } = env
  const other = await api(root + '/issues', { title: '표지 교정' })
  await page.getByTestId('nav-issues').click()
  await page.locator('.d-global').getByText('표지 교정', { exact: true }).click()
  const comment = field('댓글')
  await comment.click()
  await page.keyboard.type('첫 줄은 이렇게 고칩니다')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft')
  const place = async () => ({
    issue: await page.locator('.d-global:visible .pl-detail').getAttribute('data-aibo-issue'),
    ...(await comment.evaluate((el) => ({
      text: el.value,
      from: el.selectionStart,
      to: el.selectionEnd,
      cursor: el === document.activeElement
    })))
  })
  const before = await place()
  assert.equal(before.issue, other.id)
  return { place, before }
}

test('V2 · a comment is being written: what is made waits', async (t) => {
  const env = await scene(t, make)
  const { ask, back, link } = env
  const { place, before } = await commenting(env)
  await ask('담당을 정리해 줘')
  await expect(link.first()).toBeVisible()
  await expect(back).toHaveCount(0)
  assert.deepEqual(await place(), before)
})

test('V1 V5 · a comment is being written: what is asked for comes up, and the draft is as it was', async (t) => {
  const env = await scene(t, see('DOC-1'))
  const { ask, shown, back, issue } = env
  const { place, before } = await commenting(env)
  await ask('로그인 문제 보여 줘')
  await expect(shown).toHaveAttribute('data-aibo-issue', issue.id)
  await back.click()
  await expect(back).toHaveCount(0)
  await expect.poll(place).toEqual(before)
})

test('V5 · the cursor does not go back into a field that was left before', async (t) => {
  const env = await scene(t, see('DOC-1'))
  const { page, ask, shown, back, issue } = env
  const { place, before } = await commenting(env)
  // A press on nothing in particular.
  const { x, y, height } = await page.locator('.d-rail').boundingBox()
  await page.mouse.click(x + 3, y + height / 2)
  assert.equal((await place()).cursor, false)
  await ask('로그인 문제 보여 줘')
  await expect(shown).toHaveAttribute('data-aibo-issue', issue.id)
  await back.click()
  await expect(back).toHaveCount(0)
  await expect.poll(async () => (await place()).issue).toBe(before.issue)
  await page.waitForTimeout(500)
  assert.equal((await place()).cursor, false)
})

test('V2 · a dialog is open: what is made waits', async (t) => {
  const env = await scene(t, make)
  const { ask, moved, link, button, dialog } = env
  await button('작업공간 추가').click()
  await expect(dialog).toBeVisible()
  await ask('담당을 정리해 줘')
  await expect(moved).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(link.first()).toBeVisible()
})

test('V3 · a message is being written: a reply of Aibo waits, and not a letter is lost', async (t) => {
  let reply
  const held = new Promise((resolve) => (reply = resolve))
  const { page, api, ws, id, title, field, button } = await scene(t, [
    () => held.then(() => ({ text: '네, 확인했어요.' }))
  ])
  const thread = page.locator('.aw-thread')
  await api(ws + '/channels', { kind: 'public', name: '검수', projectId: id })
  await title('채널').click()
  await field('메시지').fill('@아이보 확인해 줘')
  await button('보내기').click()
  await expect(field('메시지')).toHaveValue('')
  await field('메시지').pressSequentially('그리고 하나')
  reply()
  await expect(button('답글 보기')).toBeVisible()
  await page.keyboard.type(' 더 있어요')
  await expect(field('메시지')).toHaveValue('그리고 하나 더 있어요')
  await expect(thread).toHaveCount(0)
  await button('답글 보기').click()
  await expect(thread.getByText('네, 확인했어요.')).toBeVisible()
})

test('V3 V5 · back in the channel, a reply of Aibo opens its thread as before', async (t) => {
  const env = await scene(t, [...see('공지'), { text: '네, 확인했어요.' }])
  const { page, api, ws, id, title, field, button, ask, back } = env
  const add = (name) => api(ws + '/channels', { kind: 'public', name, projectId: id })
  const other = await add('공지')
  const mine = await add('검수')
  const room = page.locator('.d-global .bz-title')
  await title('채널').click()
  await page.locator('.bz-room').filter({ hasText: mine.name }).click()
  await expect(room).toHaveAttribute('data-aibo-room', mine.id)
  await ask('공지 채널 보여 줘')
  await expect(room).toHaveAttribute('data-aibo-room', other.id)
  await back.click()
  await expect(room).toHaveAttribute('data-aibo-room', mine.id)
  await field('메시지').fill('@아이보 확인해 줘')
  await button('보내기').click()
  await expect(page.locator('.aw-thread').getByText('네, 확인했어요.')).toBeVisible()
})

test('V3 · a comment is being written: a page that needs the person waits, and one press leads there', async (t) => {
  const env = await scene(t, [])
  const { api, ws, root, id, ctx, button, moved } = env
  const me = await api('/api/auth/me')
  const actor = { ...me, workspaceId: ws.split('/').at(-1), role: 'owner' }
  const anchor = await createAnchor(ctx, actor, id, { title: '예약', goalPrompt: '자리를 알아봐요' })
  const space = await api(root + '/tabs')
  const page = { id: randomUUID(), kind: 'web', title: '예약 화면', anchorId: anchor.id }
  await api(root + '/tabs', { ...space, tabs: [...space.tabs, page] }, 'PUT')
  const { place, before } = await commenting(env)
  await api(root + '/anchors/' + anchor.id + '/takeover', { tabId: page.id })
  await expect(button('이 탭으로 가기')).toBeVisible()
  assert.deepEqual(await place(), before)
  await button('이 탭으로 가기').click()
  await expect(button('제어권 반환')).toBeVisible()
  await expect(moved).toHaveCount(0)
})

for (const [rule, what, turns] of [
  ['V1', 'asked for', see('DOC-1')],
  ['V2', 'made', make]
]) {
  test(rule + ' V5 · hands are off: what is ' + what + ' comes up, with the way back', async (t) => {
    const env = await scene(t, turns)
    const { ask, shown, moved, back, tab, freeTab } = env
    await freeTab('웹 브라우저')
    await ask('부탁해')
    await expect(shown).toBeVisible()
    await back.click()
    await expect(moved).toHaveCount(0)
    await expect(tab('웹 브라우저')).toHaveAttribute('aria-selected', 'true')
  })
}

test('V5 · several moves of one request lead back to the start, until the person goes on', async (t) => {
  const two = [{ calls: [issue('첫 일')] }, { calls: [issue('둘째 일')] }, { text: '됐어요.' }]
  const env = await scene(t, [...two, ...see('DOC-1'), { text: '천만에요.' }, ...see('DOC-2')])
  const { page, ask, shown, moved, back } = env
  await ask('두 가지를 등록해 줘')
  await expect(shown).toContainText('둘째 일')
  await back.click()
  await expect(moved).toHaveCount(0)
  await ask('로그인 문제 보여 줘')
  await expect(back).toBeVisible()
  await ask('고마워')
  await expect(back).toHaveCount(0)
  await ask('첫 일도 보여 줘')
  await expect(back).toBeVisible()
  await shown.click()
  await expect(back).toHaveCount(0)
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(shown).toBeVisible()
})

test('V2 · with another window in front, what is made waits', async (t) => {
  const env = await scene(t, make)
  const { page, ask, moved, link } = env
  await page.evaluate(() => (document.hasFocus = () => false))
  await ask('담당을 정리해 줘')
  await expect(link.first()).toBeVisible()
  await expect(moved).toHaveCount(0)
})

// Longer than the app counts somebody as still at it.
const pause = (page) => page.waitForTimeout(5200)

test('V2 · words that are not sent yet keep the screen, also after a pause', async (t) => {
  const env = await scene(t, make)
  const { page, ask, back, link } = env
  const { place, before } = await commenting(env)
  await pause(page)
  await ask('담당을 정리해 줘')
  await expect(link.first()).toBeVisible()
  await expect(back).toHaveCount(0)
  assert.deepEqual(await place(), before)
})

test('V2 V5 · after a pause with the document saved, what is made comes up once', async (t) => {
  const env = await scene(t, make)
  const { page, ask, shown, back } = env
  const { place, before } = await writing(env)
  await pause(page)
  await ask('담당을 정리해 줘')
  await expect(shown).toContainText('담당 정리')
  await back.click()
  await expect.poll(place).toEqual(before)
})

test('V2 · words in a document that could not be saved keep the screen', async (t) => {
  const env = await scene(t, make)
  const { page, root, ask, back, link } = env
  const { place, id } = await writing(env)
  await page.route('**' + root + '/documents/' + id, (route) =>
    route.request().method() === 'GET' ? route.continue() : route.fulfill({ status: 500, json: {} })
  )
  await page.keyboard.type('아직')
  const before = await place()
  await pause(page)
  await ask('담당을 정리해 줘')
  await expect(link.first()).toBeVisible()
  await expect(back).toHaveCount(0)
  assert.deepEqual(await place(), before)
})

test('V5 · Aibo goes to a card on the canvas, and back the canvas lies where it did', async (t) => {
  const env = await scene(t, see('멀리 둔 표'))
  const { page, ask, back, note, button, active } = env
  const near = await note('가까운 표', '여기')
  const far = await note('멀리 둔 표', '저기')
  for (let i = 0; i < 4; i++) await button('크게').click()
  const card = (id) => active.locator('[data-card-id="' + id + '"]')
  await card(near.id).scrollIntoViewIfNeeded()
  const look = async () => ({
    size: await button('원래 크기').textContent(),
    at: await card(near.id).boundingBox()
  })
  const before = await look()
  await ask('멀리 둔 표를 보여 줘')
  await expect(card(far.id)).toBeInViewport({ ratio: 1 })
  await expect.poll(look).not.toEqual(before)
  await back.click()
  await expect.poll(look).toEqual(before)
})

test('V5 · from another tab to a card on the canvas, and back to that tab', async (t) => {
  const env = await scene(t, see('담당표'))
  const { ask, back, note, freeTab, tab } = env
  await note('담당표', '누가 무엇을 맡는지')
  await freeTab('웹 브라우저')
  await ask('담당표 보여 줘')
  await expect(tab('보드')).toHaveAttribute('aria-selected', 'true')
  await back.click()
  await expect(tab('웹 브라우저')).toHaveAttribute('aria-selected', 'true')
})

/** A microphone that hears what the test lets it hear. */
async function microphone({ page, button }, words) {
  await page.route('**/voice/health', (route) => route.fulfill({ json: { workerSttReady: true } }))
  await page.route('**/voice/transcribe', async (route) => {
    // Writing down what was said takes its time.
    await pause(page)
    await route.fulfill({ json: { text: words } })
  })
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext()
      const tone = audio.createOscillator()
      const volume = audio.createGain()
      const out = audio.createMediaStreamDestination()
      volume.gain.value = 0
      tone.connect(volume).connect(out)
      tone.start()
      window.voice = (loud) => (volume.gain.value = loud ? 0.5 : 0)
      return out.stream
    }
  })
  await button('음성 입력').click()
  await expect(button('마이크 끄기')).toBeVisible()
  return async () => {
    await page.evaluate(() => window.voice(true))
    await expect(page.locator('.st-bar')).toHaveAttribute('data-ears', 'hearing')
    // Shorter than a word is taken for a noise.
    await page.waitForTimeout(600)
    await page.evaluate(() => window.voice(false))
  }
}

for (const [hands, moves] of [
  ['scrolling', false],
  ['off', true]
]) {
  test('V2 · what is said counts from its first word, with hands ' + hands, async (t) => {
    const env = await scene(t, make)
    const { page, root, note, moved, shown, link } = env
    await note('담당표', '누가 무엇을 맡는지')
    const speak = await microphone(env, '담당을 정리해 줘')
    if (!moves) {
      await page.locator('.d-board:visible').hover()
      await page.mouse.wheel(0, 120)
    }
    const answer = page.waitForResponse((r) => r.url().endsWith(root + '/instructions'), {
      timeout: 20_000
    })
    await speak()
    await answer
    await expect(link.first()).toBeVisible()
    if (moves) await expect(shown).toBeVisible()
    else await expect(moved).toHaveCount(0)
  })
}
