import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { delta, event, usage } from '../../../apps/core/test/stand-in-endpoint.ts'
import { desktop } from './fixture.mjs'

// What takes longer than a moment lies on the canvas as glass while it is made. The test is the model:
// it decides when whoever makes something writes the next piece.

// No agent of this PC may answer for the test.
process.env.PATH = '/nonexistent'
process.env.HOME = '/nonexistent'

const handover = '결제 업무 인수인계'
const sketch = '# 결제 업무 인수인계\n\n## 현재 진행 상황\n- 결제 화면 만들기 (진행 중)\n'
const board = '팀 회고 게시판'
const boardSketch = [
  '좋았던 거: 이번 주 잘된 점을 적어 붙이는 칸',
  '아쉬운 거：불편했거나 개선이 필요한 점을 적는 칸',
  '다음에 해 볼 거: 다음 주에 시도할 아이디어를 적는 칸',
  '작성 기능: 이름과 내용을 적어 카드를 추가하는 기능'
].join('\n')

/** Words that stream out of one request to the model for as long as the test likes. */
function writer(request, response) {
  const open = () => {
    if (!response.headersSent) response.setHeader('content-type', 'text/event-stream')
  }
  function finish(reason) {
    response.write(delta({}, reason))
    response.write(event({ choices: [], usage }))
    response.end('data: [DONE]\n\n')
  }
  return {
    request,
    write(content) {
      open()
      response.write(delta({ content }))
    },
    end(content) {
      this.write(content)
      finish('stop')
    },
    call(name, args) {
      open()
      const call = { index: 0, id: randomUUID(), function: { name, arguments: JSON.stringify(args) } }
      response.write(delta({ tool_calls: [call] }))
      finish('tool_calls')
    },
    /** The app has broken the request off. */
    closed: once(response, 'close')
  }
}

/** Whoever talks and whoever makes are asked at the same time, and told apart by what they are asked. */
function models() {
  const talk = new Map()
  const desks = []
  let knock = () => {}
  function answer(request, response) {
    const at = request.messages.findLastIndex((message) => message.role === 'user')
    const input = request.messages[at].content
    const made =
      /App notice: (?:you are the one at the desk now\. Make|the user has said something about) “(.+?)”/
    const [, title] = made.exec(input) ?? []
    if (title) {
      desks.push({ title, ...writer(request, response) })
      return knock()
    }
    const round = request.messages.slice(at + 1).filter((message) => message.tool_calls).length
    const step = talk.get(input.split('User: ').at(-1))?.[round]
    return typeof step === 'function' ? step(request, response) : (step ?? { text: '네.' })
  }
  /** The next time somebody sits down to make this. */
  async function desk(title) {
    for (;;) {
      const at = desks.findIndex((one) => one.title === title)
      if (at >= 0) return desks.splice(at, 1)[0]
      await new Promise((resolve) => (knock = resolve))
    }
  }
  return { answer, talk, desk }
}

/** One request that wants something made, and what it is going to be. */
const wants = (...all) => [
  {
    text: '네, 만들게요.',
    calls: all.map(({ title, kind = 'document' }) => ({ name: 'make', args: { title, kind } }))
  },
  {
    text: all
      .map(({ title, drawn }) => (drawn ? `<sketch title="${title}">\n${drawn}\n</sketch>` : ''))
      .join('')
  }
]
const paper = (title, text) => `<document title="${title}">\n${text}`

async function scene(t, { pc } = {}) {
  const aibo = models()
  const env = await desktop(t, undefined, { aibo: aibo.answer, pc })
  const { page, root, response, button, active } = env
  const say = async (words, steps) => {
    if (steps) aibo.talk.set(words, steps)
    const request = await response(root + '/instructions', () =>
      page.evaluate((detail) => dispatchEvent(new CustomEvent('aibo:say', { detail })), words)
    )
    await request.json()
  }
  const make = (words, ...all) => say(words, wants(...all))
  const card = (title) => active.locator(`article[aria-label="${title}"]`)
  const glass = active.locator('[data-making="glass"]')
  const rows = page.locator('.st-making')
  const row = (title) => rows.filter({ hasText: title })
  const cards = () => env.api(root + '/board')
  const elsewhere = () => page.locator('.d-rail').getByTitle('이슈').first().click()
  return {
    ...env,
    ...{ aibo, say, make, card, glass, rows, row, cards, elsewhere },
    away: page.locator('.d-global'),
    back: button('돌아가기')
  }
}
const box = async (locator) => {
  // Where it lies once it has finished appearing.
  await locator.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)))
  const { x, y, width, height } = await locator.boundingBox()
  return [x, y, width, height].map(Math.round)
}
const top = async (locator) => (await box(locator.locator('.md > *').first()))[1]
const middle = async (locator) => {
  const [x, y, width, height] = await box(locator)
  return [x + width / 2, y + height / 2]
}
async function drag(page, [x, y], [dx, dy], meanwhile) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 })
  await meanwhile?.()
  await page.mouse.move(x + dx, y + dy, { steps: 4 })
  await page.mouse.up()
}

test('L9 · the glass lies where the document will lie: the sketch, then the text from the top, then the document', async (t) => {
  const { page, aibo, make, card, glass, cards } = await scene(t)
  await make('인수인계 문서 써 줘', { title: handover, drawn: sketch })
  const desk = await aibo.desk(handover)
  await expect(glass).toHaveAttribute('aria-busy', 'true')
  await expect(glass.getByRole('heading', { name: '현재 진행 상황' })).toBeVisible()
  await expect(glass.locator('.now')).toHaveText('만드는 중')
  const id = await glass.getAttribute('data-card-id')
  const place = await box(glass)

  desk.write(paper(handover, '## 지금 상태\n결제 화면을 만들고 있어요.\n'))
  await expect(glass).toContainText('결제 화면을 만들고 있어요.')
  await expect(glass).not.toContainText('현재 진행 상황')
  await expect(glass.locator('.now')).toHaveText('“지금 상태” 쓰는 중')
  const first = await top(glass)
  desk.write('\n## 남은 일\n- 환불 흐름\n')
  await expect(glass.locator('.now')).toHaveText('“남은 일” 쓰는 중')
  assert.equal(await top(glass), first)
  assert.deepEqual(await cards(), [])

  await page.reload()
  await expect(glass).toContainText('환불 흐름')
  assert.equal(await glass.getAttribute('data-card-id'), id)
  assert.deepEqual(await box(glass), place)

  const element = await glass.elementHandle()
  desk.end('- 영수증 메일\n</document>\n다 썼어요.')
  await expect(glass).toHaveCount(0)
  await expect(card(handover)).toContainText('영수증 메일')
  await expect(card(handover)).not.toHaveAttribute('data-making')
  assert.ok(await element.evaluate((el) => el.isConnected), 'The pane itself has turned into the card')
  assert.equal(await card(handover).getAttribute('data-card-id'), id)
  assert.deepEqual(await box(card(handover)), place)
  assert.equal(await top(card(handover)), first)
  assert.deepEqual(
    (await cards()).map((one) => one.id),
    [id]
  )
})

test('L9 · a view: its parts, never its source, then the real page', async (t) => {
  const { aibo, make, card, glass, active } = await scene(t, { pc: true })
  await make('회고 게시판 만들어 줘', { title: board, kind: 'view', drawn: boardSketch })
  const desk = await aibo.desk(board)
  await expect(glass.locator('.part b')).toHaveText([
    '좋았던 거',
    '아쉬운 거',
    '다음에 해 볼 거',
    '작성 기능'
  ])
  const id = await glass.getAttribute('data-card-id')
  const place = await box(glass)
  const element = await glass.elementHandle()
  desk.write(`<view title="${board}" width="760">\n<style>.a{}</style><h2>우리 팀</h2>`)
  // Once the next glass is there, what was written before it has arrived as well.
  await make('하나 더 써 줘', { title: '다음 글' })
  await expect(card('다음 글')).toBeVisible()
  await expect(card(board).locator('.part')).toHaveCount(4)
  await expect(active.getByText(/<h2>|\.a\{/)).toHaveCount(0)
  // The pages of views are served by the app of a PC only.
  process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  desk.end('\n</view>\n다 만들었어요.')
  await expect(
    card(board).frameLocator('iframe').getByRole('heading', { name: '우리 팀' })
  ).toBeVisible()
  await expect(card(board)).not.toHaveAttribute('data-making')
  assert.equal(await card(board).getAttribute('data-card-id'), id)
  assert.deepEqual(await box(card(board)), place)
  assert.ok(await element.evaluate((el) => el.isConnected), 'The pane itself has turned into the card')
})

test('L9 · an answer, a look and a small change bring no glass', async (t) => {
  const { page, say, active } = await scene(t)
  await active.locator('editor-host').evaluate((el) => {
    const root = el.getRootNode()
    window.sawMaking = 0
    new MutationObserver(() => {
      window.sawMaking += root.querySelectorAll('[data-making]').length
    }).observe(root, { subtree: true, childList: true, attributes: true })
  })
  await say('좋은 아침', [{ text: '좋은 아침이에요.' }])
  await say('이슈 뭐 있어?', [
    { calls: [{ name: 'find', args: { what: 'issues' } }] },
    { text: '없어요.' }
  ])
  await say('우유 사기 적어 둬', [
    { calls: [{ name: 'write_issues', args: { issues: [{ title: '우유 사기' }] } }] },
    { text: '적어 뒀어요.' }
  ])
  await expect(page.getByText('적어 뒀어요.').first()).toBeVisible()
  assert.equal(await page.evaluate(() => window.sawMaking), 0)
  await expect(page.locator('.st-making')).toHaveCount(0)
})

test('the glass can’t be dragged, selected, opened or deleted, and a card moves while it fills', async (t) => {
  const { page, aibo, note, make, glass, cards, active, button, field } = await scene(t)
  const memo = await note('장보기', '우유')
  await make('인수인계 문서 써 줘', { title: handover, drawn: sketch })
  const desk = await aibo.desk(handover)
  await expect(glass).toBeVisible()
  const place = await box(glass)
  const inside = await middle(glass)
  const chosen = active.locator('[data-selected]')

  await drag(page, inside, [-120, 80])
  assert.deepEqual(await box(glass), place)
  await page.mouse.click(...inside)
  await page.keyboard.press('Delete')
  await page.keyboard.press(' ')
  await page.mouse.dblclick(...inside)
  await expect(chosen).toHaveCount(0)
  await expect(field('메모 내용')).toHaveCount(0)
  await expect(glass).toBeVisible()
  await expect(glass).not.toHaveAttribute('tabindex')
  await expect(page.getByRole('tab', { selected: true })).toHaveText('보드')

  // A band over both of them.
  const note0 = active.locator(`[data-card-id="${memo.id}"]`)
  const [x, y] = await box(note0)
  await drag(page, [x - 12, y - 12], [place[0] + place[2] - x, place[3] / 2])
  await expect(chosen).toHaveCount(1)
  await expect(active.getByRole('button', { name: /아이보에게 묻기/ })).toHaveText(/1$/)
  await page.keyboard.press('Escape')

  const before = await box(note0)
  await drag(page, await middle(note0), [40, 260], async () => {
    desk.write(paper(handover, '## 지금 상태\n'))
    await expect(glass).toContainText('지금 상태')
    desk.write('결제 화면을 만들고 있어요.\n')
    await expect(glass).toContainText('결제 화면을 만들고 있어요.')
  })
  const after = await box(note0)
  assert.deepEqual([after[0] - before[0], after[1] - before[1]], [40, 260])
  await expect
    .poll(async () => (await cards()).map((card) => [card.x - memo.x, card.y - memo.y]))
    .toEqual([[40, 260]])
  await expect(button('돌아가기')).toHaveCount(0)
  desk.end('</document>\n다 썼어요.')
  await expect(glass).toHaveCount(0)
})

test('L2 · the button on the glass and the one beside Aibo stop this one only', async (t) => {
  const { aibo, make, card, glass, row, rows, cards, elsewhere, button, active } = await scene(t)
  const titles = ['첫 번째 글', '두 번째 글', '세 번째 글']
  await make('글 세 개 써 줘', ...titles.map((title) => ({ title, drawn: '## 하나' })))
  const [one, two, three] = await Promise.all(titles.map((title) => aibo.desk(title)))
  await expect(glass).toHaveCount(3)

  await card(titles[0]).hover()
  await button('“첫 번째 글” 멈추기').click()
  await expect(glass).toHaveCount(2)
  await one.closed

  await elsewhere()
  await expect(rows).toHaveCount(2)
  await row(titles[1]).getByRole('button', { name: '“두 번째 글” 멈추기' }).click()
  await two.closed
  await expect(rows).toHaveText([/세 번째 글.*만드는 중/])
  await row(titles[2])
    .getByRole('button', { name: /만드는 중/ })
    .click()
  await expect(glass).toHaveCount(1)
  three.end(paper(titles[2], '끝까지 썼어요.\n</document>\n다 썼어요.'))
  await expect(card(titles[2])).toContainText('끝까지 썼어요.')
  await expect(active.locator('article')).toHaveCount(1)
  assert.equal((await cards()).length, 1)
})

test('V2 · hands off in another tab: the screen goes to the glass once, and one press leads back', async (t) => {
  const { aibo, say, glass, away, back, elsewhere, row } = await scene(t)
  await elsewhere()
  await expect(away).toBeVisible()
  // Aibo is still talking when the text comes.
  let talking
  const [calls, sketched] = wants({ title: handover, drawn: sketch })
  const request = say('인수인계 문서 써 줘', [
    calls,
    (...asked) => void (talking = writer(...asked)).write(sketched.text)
  ])
  const desk = await aibo.desk(handover)
  await expect(glass).toBeVisible()
  await expect(away).toHaveCount(0)

  desk.write(paper(handover, '## 지금 상태\n결제 화면을 만들고 있어요.\n'))
  await expect(glass).toContainText('결제 화면을 만들고 있어요.')
  await back.click()
  await expect(away).toBeVisible()
  desk.write('## 남은 일\n')
  await expect(row(handover)).toContainText('만드는 중')
  talking.end(' ')
  await request
  await expect(back).toHaveCount(0)
  await expect(away).toBeVisible()
  desk.end('</document>\n다 썼어요.')
  await expect(row(handover)).toHaveCount(0)
})

/** They want to see an issue as soon as it is there, and whoever makes it opens it at the end. */
async function awaited(env) {
  const issue = await env.api(env.root + '/issues', { title: '배포 점검' })
  await env.make('점검할 일을 나눠 줘. 다 되면 보여 줘', { title: '배포 점검', kind: 'issues' })
  const desk = await env.aibo.desk('배포 점검')
  desk.call('open', { thing: 'DOC-1' })
  const last = await env.aibo.desk('배포 점검')
  const shown = env.page.locator('.d-global:visible .pl-detail')
  return { issue, shown, end: () => last.end('세 가지로 나눴어요.') }
}

test('V3 · what I want to see as soon as it is there comes up when it is told, and one press leads back', async (t) => {
  const env = await scene(t)
  const { page, away, back } = env
  const { issue, shown, end } = await awaited(env)
  await expect(away).toHaveCount(0)
  end()
  await expect(shown).toHaveAttribute('data-aibo-issue', issue.id)
  await expect(page.getByText('세 가지로 나눴어요.').first()).toBeVisible()
  await back.click()
  await expect(away).toHaveCount(0)
})

test('V3 · whoever is writing by then finds it beside Aibo', async (t) => {
  const env = await scene(t)
  const { page, root, response, button, field, away, back } = env
  const { issue, shown, end } = await awaited(env)
  await response(root + '/documents', () => button('새 문서').click())
  await expect(field('문서 제목')).toBeVisible({ timeout: 15_000 })
  await field('문서 제목').fill('작업 노트')
  await field('문서 제목').press('Enter')
  await page.keyboard.insertText('쓰는 중')
  end()
  const link = page.locator('[data-result="issue"]')
  await expect(link).toContainText('배포 점검')
  await page.keyboard.insertText(' 그대로')
  await expect(page.locator('.dp-page:visible')).toContainText('쓰는 중 그대로')
  await expect(away).toHaveCount(0)
  await expect(back).toHaveCount(0)
  await link.click()
  await expect(shown).toHaveAttribute('data-aibo-issue', issue.id)
})

test('V2 · writing in a document: the screen stays, and the line beside Aibo leads there', async (t) => {
  const { page, aibo, make, glass, row, root, response, button, field } = await scene(t)
  await response(root + '/documents', () => button('새 문서').click())
  const editor = page.locator('.dp-page:visible')
  await expect(field('문서 제목')).toBeVisible({ timeout: 15_000 })
  await field('문서 제목').fill('작업 노트')
  await field('문서 제목').press('Enter')
  await page.keyboard.insertText('쓰는 중')
  await make('인수인계 문서 써 줘', { title: handover, drawn: sketch })
  await aibo.desk(handover)
  await expect(row(handover)).toContainText('만드는 중')
  await expect(editor).toBeVisible()
  await expect(glass).toBeHidden()
  await page.keyboard.insertText(' 그대로')
  await expect(editor).toContainText('쓰는 중 그대로')
  await row(handover)
    .getByRole('button', { name: /만드는 중/ })
    .click()
  await expect(glass).toBeInViewport()
  await expect(row(handover)).toHaveCount(0)
})

test('V2 L2 · what is made while I write has one way to it, and none is left after a stop', async (t) => {
  const { page, aibo, make, row, rows, root, response, button, field } = await scene(t)
  await response(root + '/documents', () => button('새 문서').click())
  await expect(field('문서 제목')).toBeVisible({ timeout: 15_000 })
  await field('문서 제목').fill('작업 노트')
  await field('문서 제목').press('Enter')
  await page.keyboard.insertText('쓰는 중')
  await make('인수인계 문서 써 줘', { title: handover, drawn: sketch })
  const desk = await aibo.desk(handover)
  await expect(row(handover)).toContainText('만드는 중')
  await expect(page.getByText('네, 만들게요.').first()).toBeVisible()
  await expect(page.locator('[data-result]')).toHaveCount(0)
  await row(handover)
    .getByRole('button', { name: '“' + handover + '” 멈추기' })
    .click()
  await desk.closed
  await expect(rows).toHaveCount(0)
  await expect(page.locator('[data-result]')).toHaveCount(0)
})

test('L9 · what I delete before I was told of it does not come back as glass', async (t) => {
  const { page, aibo, make, card, glass, cards, active } = await scene(t)
  await make('인수인계 문서 써 줘', { title: handover, drawn: sketch })
  const desk = await aibo.desk(handover)
  await expect(glass).toBeVisible()
  // I go on talking, and that answer takes a while.
  let talking
  aibo.talk.set('긴 이야기 해 줘', [(...asked) => void (talking = writer(...asked)).write('옛날에 ')])
  await page.evaluate(() => dispatchEvent(new CustomEvent('aibo:say', { detail: '긴 이야기 해 줘' })))
  await expect.poll(() => !!talking).toBe(true)
  desk.end(paper(handover, '내용\n</document>\n다 썼어요.'))
  await expect(card(handover)).not.toHaveAttribute('data-making')
  await card(handover).hover()
  await card(handover).getByRole('button', { name: '문서 삭제' }).click()
  await expect.poll(async () => (await cards()).length).toBe(0)
  await expect(active.locator('article')).toHaveCount(0)
  // It would have come back with the next word about it.
  await page.waitForTimeout(500)
  assert.equal(await active.locator('article').count(), 0)
  talking.end('끝.')
  await expect(page.getByText('다 썼어요.').first()).toBeVisible()
  assert.equal(await active.locator('article').count(), 0)
})

test('600×400 · however much is being made, each of it can be opened and stopped', async (t) => {
  const { page, aibo, make, rows, row, elsewhere, glass } = await scene(t)
  const titles = ['첫 번째 글', '두 번째 글', '세 번째 글']
  await make('글 세 개 써 줘', ...titles.map((title) => ({ title, drawn: '## 하나' })))
  const [one] = await Promise.all(titles.map((title) => aibo.desk(title)))
  await elsewhere()
  await expect(rows).toHaveCount(3)
  for (const size of [
    { width: 660, height: 700 },
    { width: 600, height: 400 }
  ]) {
    await page.setViewportSize(size)
    for (const title of titles)
      for (const button of await row(title).getByRole('button').all())
        await button.click({ trial: true, timeout: 3000 })
  }
  await row(titles[0]).getByRole('button', { name: '“첫 번째 글” 멈추기' }).click()
  await one.closed
  await expect(rows).toHaveCount(2)
  await row(titles[1])
    .getByRole('button', { name: /만드는 중/ })
    .click()
  await expect(glass.first()).toBeVisible()
})

test('L5 · what I was told of in another project is over for this window, too', async (t) => {
  const { page, api, aibo, make, glass, project, ws, root } = await scene(t)
  await make('인수인계 문서 써 줘', { title: handover, drawn: sketch })
  const desk = await aibo.desk(handover)
  await expect(glass).toBeVisible()
  await project('둘째', 'TWO')
  let list
  page.on('response', async (answer) => {
    if (new URL(answer.url()).pathname === ws + '/assistant/makings') list = await answer.json()
  })
  desk.end(paper(handover, '내용\n</document>\n다 썼어요.'))
  await expect(page.getByText('다 썼어요.').first()).toBeVisible()
  await expect.poll(() => api(ws + '/assistant/makings')).toEqual([])
  await expect.poll(() => list).toEqual([])
  // Otherwise it would be asked for again, and stand in the way of what comes from elsewhere.
  const asked = []
  page.on('request', (request) => {
    if (request.postData()?.includes('"news"')) asked.push(new URL(request.url()).pathname)
  })
  await project('셋째', 'THR')
  await page.waitForTimeout(2500)
  assert.deepEqual(
    asked.filter((path) => path === root + '/companion'),
    []
  )
})

test('V4 · scrolled away from the glass, the line appears beside Aibo, and goes when I come back', async (t) => {
  const { page, api, root, aibo, note, make, glass, row, active } = await scene(t)
  const far = await note('멀리', '저 아래')
  await api(root + '/board/' + far.id, { ...far, y: 3000 }, 'PUT')
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await expect(active.locator(`[data-card-id="${far.id}"]`)).toBeAttached()
  await make('인수인계 문서 써 줘', { title: handover, drawn: sketch })
  await aibo.desk(handover)
  await expect(glass).toBeInViewport()
  await expect(row(handover)).toHaveCount(0)
  const canvas = active.locator('section.edgeless')
  const [x, y] = await box(canvas)
  await page.mouse.move(x + 40, y + 40)
  await page.mouse.wheel(0, 2500)
  await expect(row(handover)).toContainText('만드는 중')
  await page.mouse.wheel(0, -2500)
  await expect(row(handover)).toHaveCount(0)
})

test('L10 · what I say about it meanwhile: the text begins anew in the same pane', async (t) => {
  const { aibo, say, make, card, glass, cards } = await scene(t)
  await make('안내문 써 줘', { title: '회의 안내' })
  const first = await aibo.desk('회의 안내')
  first.write(paper('회의 안내', '금요일 세 시에 모여요.\n'))
  await expect(glass).toContainText('금요일')
  const id = await glass.getAttribute('data-card-id')
  await say('목요일 두 시로 바꿔 줘', [
    { text: '네, 바꿀게요.', calls: [{ name: 'tell', args: { title: '회의 안내' } }] },
    { text: '…' }
  ])
  await first.closed
  const second = await aibo.desk('회의 안내')
  second.write(paper('회의 안내', '목요일 두 시에 모여요.\n'))
  await expect(glass).toContainText('목요일')
  await expect(glass).not.toContainText('금요일')
  await expect(glass).toHaveCount(1)
  assert.equal(await glass.getAttribute('data-card-id'), id)
  second.end('</document>\n바꿨어요.')
  await expect(card('회의 안내')).toContainText('목요일')
  assert.deepEqual(
    (await cards()).map((one) => one.id),
    [id]
  )
})

test('L1 · a question of whoever makes it shows beside Aibo, and its answer goes on with the work', async (t) => {
  const { page, aibo, say, make, card, button } = await scene(t)
  await make('초대장 써 줘', { title: '초대장' })
  const desk = await aibo.desk('초대장')
  desk.call('ask', { question: '언제로 할까요?', choices: ['금요일', '토요일'] })
  const question = page.getByRole('group', { name: '언제로 할까요?' })
  await expect(question).toBeVisible()
  await say('좋은 아침', [{ text: '좋은 아침이에요.' }])
  await expect(page.getByText('좋은 아침이에요.').first()).toBeVisible()
  await button('토요일').click()
  const then = await aibo.desk('초대장')
  await expect(question).toHaveCount(0)
  then.end(paper('초대장', '토요일에 봐요.\n</document>\n보낼 준비가 됐어요.'))
  await expect(card('초대장')).toContainText('토요일에 봐요.')
})

test('a card that is being changed keeps working as a card', async (t) => {
  const { page, api, root, aibo, make, card, glass, cards, active } = await scene(t)
  const { id } = await api(root + '/documents', { title: '회의록', markdown: '- 하나' })
  const there = card('회의록')
  await expect(there).toBeVisible()
  await make('회의록에 둘 더해 줘', { title: '회의록' })
  const desk = await aibo.desk('회의록')
  await expect(there).toHaveAttribute('data-making', 'changing')
  await expect(there.locator('.now')).toHaveText('만드는 중')
  await expect(glass).toHaveCount(0)
  await expect(there.locator('.now')).toBeVisible()
  await there.hover()
  await expect(there.locator('.now')).toBeHidden()
  await expect(there.getByRole('button', { name: '문서 삭제' })).toBeVisible()
  const before = (await cards())[0]
  await drag(page, await middle(there), [60, 90])
  await expect(active.locator('[data-selected]')).toHaveAttribute('data-card-id', id)
  await expect
    .poll(async () => (await cards()).map((one) => [one.x - before.x, one.y - before.y]))
    .toEqual([[60, 90]])
  desk.end('다 봤어요.')
  await expect(there).not.toHaveAttribute('data-making')
})

test('what is made behind an enlarged view shows beside Aibo, and pressing stop is answered', async (t) => {
  const { page, aibo, make, card, row } = await scene(t, { pc: true })
  await make(
    '회고 게시판이랑 인수인계 문서 만들어 줘',
    { title: board, kind: 'view', drawn: boardSketch },
    { title: handover, drawn: sketch }
  )
  const [desk, next] = await Promise.all([board, handover].map((title) => aibo.desk(title)))
  await expect(row(handover)).toHaveCount(0)
  process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  desk.end(`<view title="${board}">\n<textarea aria-label="메모"></textarea>\n</view>\n다 만들었어요.`)
  await expect(card(board).frameLocator('iframe').getByLabel('메모')).toBeVisible()
  await card(board).getByRole('button', { name: '크게 보기' }).click()
  const large = page.getByRole('region', { name: board })
  await large.frameLocator('iframe').getByLabel('메모').pressSequentially('쓰는 중')
  // Its place is on the board, and the board lies behind.
  await expect(row(handover)).toBeVisible()
  await expect(large).toBeVisible()
  delete process.env.AIBO_DESKTOP_TOKEN
  await row(handover)
    .getByRole('button', { name: /멈추기/ })
    .click()
  await next.closed
  await expect(page.locator('.st-subtitle')).toContainText('멈췄어요')
  await expect(row(handover)).toHaveCount(0)
})
