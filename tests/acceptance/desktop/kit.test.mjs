import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { pageOf, policy, withParts } from '../../../apps/core/src/desk/views.ts'

// The ready parts of a view, on the page as Core serves it and closed off in the same way. The app at
// the other end of the line is played here, so that a change of the project can come at the very moment
// somebody is typing or dragging.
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
    window.kept = null
    addEventListener('message', ({ data, ports: [port] }) => {
      if (data?.aibo !== 'line') return
      window.line = port
      port.onmessage = ({ data: { id, type, value, pressed } }) => {
        window.said.push({ type, value, pressed })
        if (type === 'save') window.kept = value
        const answer = { data: window.issues, load: window.kept }[type] ?? null
        if (id) setTimeout(() => port.postMessage({ id, value: answer }), 10)
      }
    })
  }, issues)
  await page.route('http://view.test/**', (r) =>
    r.request().url().endsWith('/')
      ? r.fulfill({
          body: pageOf(withParts(`<script>${script}</script>`), 'key'),
          contentType: 'text/html',
          headers: { 'content-security-policy': policy }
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
  await expect(rows).toHaveCount(0)
  await page.keyboard.press('Backspace')
  await expect(rows).toHaveText([/^Payment/])

  // What comes from outside appears around the field, which nobody takes away from the person.
  await change([...first, issue(4, 'Pay the printer', local(5))])
  await expect(rows).toHaveCount(2)
  await expect(field).toBeFocused()
  await page.keyboard.type('x')
  await expect(field).toHaveValue('Paxy')
  await expect(rows).toHaveCount(0)
  assert.deepEqual([problems, flaws], [[], []])
})

test('View · 한글 finds its rows while it is still being composed', async (t) => {
  const first = [issue(1, '한글 이슈', null), issue(2, '다른 일', null)]
  const { page, change } = await open(t, list, first)
  const field = page.getByLabel('Find')
  const rows = page.locator('.rows button')
  await field.click()
  const keys = await page.context().newCDPSession(page)
  const compose = async (text, found) => {
    await keys.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 })
    await expect(rows).toHaveCount(found)
    await expect(field).toHaveValue(text)
  }
  await compose('ㅎ', 0)
  await compose('하', 0)
  await change([...first, issue(3, '하나 더', null)])
  await expect(rows).toHaveText(['하나 더'])
  await compose('한', 1)
  await keys.send('Input.insertText', { text: '한' })
  await expect(rows).toHaveText(['한글 이슈'])
  await expect(field).toHaveValue('한')
  await expect(field).toBeFocused()
})

// The next two are written as such pages usually are. They say nothing of focus or drafts.
const wall = `const { h, show } = aibo
const again = show(async () => {
  const notes = (await aibo.load()) ?? []
  const put = async (next) => { await aibo.save(next); again() }
  const column = (name) => {
    const field = h('input', { placeholder: name })
    const add = (e) => { e.preventDefault(); if (field.value) put([...notes, { name, text: field.value }]) }
    return h('section', h('header', h('h2', name)),
      h('.rows', notes.filter((n) => n.name === name).map((n) =>
        h('div', h('.main', n.text), h('button.end', { onclick: () => put(notes.filter((x) => x !== n)) }, 'Delete')))),
      h('form.line', { onsubmit: add }, field, h('button', { type: 'submit' }, 'Add')))
  }
  return h('.cols', column('Good'), column('Bad'))
})`

test('View · notes written one after the other all arrive, and what is half written stays', async (t) => {
  const { page, change, problems } = await open(t, wall, [])
  const [good, bad] = ['Good', 'Bad'].map((name) => page.getByPlaceholder(name))
  const notes = (n) => page.locator('section').nth(n).locator('.main')
  await bad.fill('half a sen')
  await good.click()
  for (const text of ['one', 'two', 'three']) {
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    await expect(notes(0).filter({ hasText: text })).toHaveCount(1)
    // The next one can be written at once.
    await expect(good).toHaveValue('')
    await expect(good).toBeFocused()
  }
  await expect(bad).toHaveValue('half a sen')
  await page.getByRole('button', { name: 'Delete' }).nth(1).click()
  await expect(notes(0)).toHaveText(['one', 'three'])
  await expect(bad).toHaveValue('half a sen')
  await change([])
  await page.waitForTimeout(80)
  await expect(bad).toHaveValue('half a sen')

  // With the button as well, also when the project changes between pressing and letting go.
  await bad.click()
  await page.keyboard.press('End')
  await page.keyboard.type('tence')
  const at = await page.getByRole('button', { name: 'Add' }).nth(1).boundingBox()
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  await change([])
  await page.waitForTimeout(120)
  await page.mouse.up()
  await expect(notes(1)).toHaveText(['half a sentence'])
  await expect(bad).toHaveValue('')
  await expect(notes(0)).toHaveText(['one', 'three'])
  assert.deepEqual(problems, [])
})

const scales = `const { h, show } = aibo
const weights = { Price: 5, Ease: 5 }
let limit = 1
const again = show(async () => {
  await aibo.data('issues')
  return [
    Object.keys(weights).map((name) => h('label.line', name,
      h('input', { type: 'range', min: 0, max: 10, value: weights[name], ariaLabel: name,
        oninput: (e) => { weights[name] = +e.target.value; again() } }),
      h('b', weights[name]))),
    h('input', { type: 'number', step: 'any', ariaLabel: 'Limit', value: limit,
      oninput: (e) => { limit = Number(e.target.value); again() } }),
    h('output', 'Limit ' + limit),
    h('details', h('summary', 'More'), 'Said once'),
    h('.long', { style: 'height:60px;overflow:auto' }, h('div', { style: 'height:400px' }, 'Long'))
  ]
})`

test('View · a slider follows the hand, decimals can be typed, what is open stays open', async (t) => {
  const { page, change, problems } = await open(t, scales, [])
  const price = page.getByRole('slider', { name: 'Price' })
  const { x, y, width, height } = await price.boundingBox()
  const middle = y + height / 2
  const value = (name) => page.locator('label', { hasText: name }).locator('b')
  await page.mouse.move(x + width / 2, middle)
  await page.mouse.down()
  const passed = new Set()
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(x + width / 2 + ((width / 2 - 4) * i) / 8, middle)
    if (i === 4) await change([])
    await page.waitForTimeout(50)
    passed.add(await value('Price').textContent())
    assert.equal(await price.inputValue(), await value('Price').textContent())
  }
  await page.mouse.up()
  await expect(value('Price')).toHaveText('10')
  await expect(value('Ease')).toHaveText('5')
  assert(passed.size >= 5, [...passed].join())

  const limit = page.getByLabel('Limit')
  await limit.click()
  await page.keyboard.press('ControlOrMeta+a')
  for (const [key, shown] of [
    ['1', '1'],
    ['.', '1'],
    ['0', '1'],
    ['5', '1.05']
  ]) {
    await page.keyboard.press(key)
    if (key !== '.') await expect(page.locator('output')).toHaveText('Limit ' + shown)
  }
  await expect(limit).toHaveValue('1.05')

  await page.getByText('More').click()
  await page.locator('.long').evaluate((e) => (e.scrollTop = 90))
  await change([])
  await page.waitForTimeout(120)
  await expect(page.locator('details')).toHaveAttribute('open', '')
  assert.equal(await page.locator('.long').evaluate((e) => e.scrollTop), 90)
  assert.deepEqual(problems, [])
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
    const left = (place) => place.evaluate((e) => e.getBoundingClientRect().left)
    const x = (title) => left(page.locator('.time > *', { hasText: title }).locator('.point'))
    const now = await left(page.locator('.now').first())
    const days = [await x('Broken path'), now, await x('Payment'), await x('Release')]
    assert.deepEqual(
      days,
      days.toSorted((a, b) => a - b)
    )
    await page.locator('.time > button').first().click()
    await expect.poll(async () => (await said('open')).map((m) => m.value.issue)).toEqual([1])
  }
})
