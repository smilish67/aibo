import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { pageOf, withParts } from '../../../apps/core/src/desk/views.ts'

// The ready parts of a view, on the page as Core serves it. The app at the other end of the line is
// played here, so that a change of the project can come at the very moment somebody is typing.
const local = (n) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((x) => String(x).padStart(2, '0'))
    .join('-')
}
const issue = (id, title, due) => ({ id, key: 'DR-' + id, title, due, stage: 'started', assignee: null })

async function open(t, script, issues, width = 640) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width, height: 500 } })
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  await page.addInitScript((issues) => {
    window.issues = issues
    window.said = []
    addEventListener('message', ({ data, ports: [port] }) => {
      if (data?.aibo !== 'line') return
      window.line = port
      port.onmessage = ({ data: asked }) => {
        window.said.push(asked)
        if (asked.id)
          port.postMessage({ id: asked.id, value: asked.type === 'data' ? window.issues : null })
      }
    })
  }, issues)
  await page.route('http://view.test/**', (r) =>
    r.request().url().endsWith('/')
      ? r.fulfill({
          body: pageOf(withParts(`<script>${script}</script>`), 'key'),
          contentType: 'text/html'
        })
      : r.abort()
  )
  await page.goto('http://view.test/')
  const said = (type) => page.evaluate((type) => window.said.filter((m) => m.type === type), type)
  await expect.poll(async () => (await said('ready')).length, { timeout: 7000 }).toBe(1)
  /** Something in the project changes while the page is open. */
  const change = (issues) =>
    page.evaluate((issues) => {
      window.issues = issues
      window.line.postMessage({ type: 'changed' })
    }, issues)
  return { page, said, change, problems, flaws: (await said('ready'))[0].value }
}

const list = `const { h, show, when, days } = aibo
let word = '', pressed = 0
const again = show(async () => {
  const issues = await aibo.data('issues')
  return [
    h('input', { ariaLabel: 'Find', value: word, oninput: (e) => { word = e.target.value; again() } }),
    h('button.primary', { onclick: () => { pressed++; again() } }, 'Pressed ' + pressed),
    h('.rows', issues.filter((i) => i.title.includes(word)).map((i) =>
      h('button', { onclick: () => aibo.open({ issue: i.id }) },
        h('.main', h('b', i.title), i.assignee && h('small', i.assignee)),
        h('span.end', { class: days(i.due) < 0 && 'red' }, when(i.due)))))
  ]
})`

test('View · a list from the ready parts follows the project and leaves typing alone', async (t) => {
  const first = [
    issue(1, 'Payment', local(2)),
    issue(2, 'Broken path', local(-3)),
    issue(3, 'Someday', null)
  ]
  const { page, said, change, problems, flaws } = await open(t, list, first)
  const rows = page.locator('.rows button')
  await expect(rows).toHaveText([/^Payment.+/, /^Broken path.+/, 'Someday'])
  await expect(rows.nth(1).locator('.end')).toHaveClass('end red')
  await expect(rows.nth(0).locator('.end')).toHaveClass('end')
  await rows.nth(0).click()
  const opened = async () => (await said('open')).map((m) => [m.value.issue, m.pressed])
  await expect.poll(opened).toEqual([[1, true]])

  // Drawn anew, the button that was pressed still has the focus.
  const button = page.getByRole('button', { name: /Pressed/ })
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(button).toHaveText('Pressed 1')
  await expect(button).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button).toHaveText('Pressed 2')

  // Every letter draws anew, and the next one still goes to the same place.
  const field = page.getByLabel('Find')
  await field.click()
  await page.keyboard.type('Pay')
  await expect(rows).toHaveText([/^Payment/])
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.type('x')
  await expect(field).toHaveValue('Paxy')
  await page.keyboard.press('Backspace')
  await expect(rows).toHaveText([/^Payment/])

  // What comes from outside waits until the person is done.
  await change([...first, issue(4, 'Pay the printer', local(5))])
  await page.waitForTimeout(250)
  await expect(rows).toHaveCount(1)
  await expect(field).toBeFocused()
  await button.focus()
  await expect(rows).toHaveCount(2)
  assert.deepEqual([problems, flaws], [[], []])
})

test('View · letters that are being composed are not torn apart', async (t) => {
  const { page } = await open(t, list, [issue(1, '한글 이슈', null), issue(2, '다른 일', null)])
  const field = page.getByLabel('Find')
  await field.click()
  const keys = await page.context().newCDPSession(page)
  for (const text of ['ㅎ', '하', '한']) {
    await keys.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 })
    await page.waitForTimeout(60)
    await expect(field).toHaveValue(text)
  }
  await keys.send('Input.insertText', { text: '한' })
  await expect(page.locator('.rows button')).toHaveText(['한글 이슈'])
  await expect(field).toHaveValue('한')
  await expect(field).toBeFocused()
})

test('View · a timeline keeps its labels apart and says what a day off is', async (t) => {
  const script = `const { h, show, timeline } = aibo
  show(async () => timeline((await aibo.data('issues')).map((i) => ({ title: i.title, note: i.key, to: i.due, onclick: () => aibo.open({ issue: i.id }) })).concat({ title: 'Building', from: '${local(-2)}', to: '${local(4)}', class: 'pink' }),
    { marks: [{ day: '${local(1)}', title: 'Day off', class: 'yellow' }] }))`
  const issues = [
    issue(1, 'Payment', local(2)),
    issue(2, 'Broken path', local(-3)),
    issue(3, 'Release', local(9))
  ]
  for (const width of [900, 640, 380]) {
    const { page, problems, flaws, said } = await open(t, script, issues, width)
    assert.deepEqual([problems, flaws], [[], []], String(width))
    const labels = page.locator('.axis .track > :visible')
    await expect(labels.filter({ hasText: 'Day off' })).toHaveCount(1)
    await expect(labels.filter({ hasText: /^(Today|오늘)$/ })).toHaveCount(1)
    const boxes = await labels.evaluateAll((all) => all.map((e) => e.getBoundingClientRect().toJSON()))
    boxes.sort((a, b) => a.left - b.left)
    for (let i = 1; i < boxes.length; i++) assert(boxes[i].left >= boxes[i - 1].right + 7, String(width))
    // A deadline lies on its day, late ones on the other side of today.
    const x = (title) =>
      page
        .locator('.time > *', { hasText: title })
        .locator('.point')
        .evaluate((e) => e.getBoundingClientRect().left)
    const now = await page
      .locator('.now')
      .first()
      .evaluate((e) => e.getBoundingClientRect().left)
    assert(
      (await x('Broken path')) < now &&
        now < (await x('Payment')) &&
        (await x('Payment')) < (await x('Release'))
    )
    await page.locator('.time > button').first().click()
    await expect.poll(async () => (await said('open')).map((m) => m.value.issue)).toEqual([1])
  }
})
