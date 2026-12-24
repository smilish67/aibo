import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'
import { pageOf, policy, withParts } from '../../../apps/core/src/desk/views.ts'
import { isAboutKeeping } from '../../../packages/client/src/view-line.ts'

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

async function open(t, script, issues, width = 640, { kept = null, finger = false, wrong } = {}) {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width, height: 500 }, hasTouch: finger })
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  const start = (given) => {
    window.issues = given.issues
    window.said = []
    window.kept = given.kept
    addEventListener('message', ({ data, ports: [port] }) => {
      if (data?.aibo !== 'line') return
      window.line = port
      port.onmessage = ({ data: { id, type, value, pressed } }) => {
        window.said.push({ type, value, pressed })
        // Another device saved since this one read: the first save is refused.
        const moved = type === 'save' && window.moved
        if (moved) window.moved = false
        const full = type === 'save' && JSON.stringify(value).length > window.room
        if (type === 'save' && !window.cut && !moved && !full) window.kept = value
        const answer = { data: window.issues, load: window.kept }[type] ?? null
        const error =
          (window.cut && 'No connection') || (moved && 'view_changed') || (full && 'view_too_large')
        if (id)
          setTimeout(() => port.postMessage({ id, ...(error ? { error } : { value: answer }) }), 10)
      }
    })
  }
  await page.addInitScript(start, { issues, kept })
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
  const keeps = () => page.evaluate(() => window.kept)
  if (!wrong) assert.deepEqual(problems, [])
  return { page, said, change, keeps, problems, flaws: (await said('ready'))[0].value }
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
  show(async () => timeline((await aibo.data('issues')).map((i) => ({ title: i.title, note: i.key, to: i.due, onclick: () => aibo.open({ issue: i.id }) })).concat({ title: 'Building', from: '${local(-2)}', to: '${local(4)}', class: 'pink' }, { title: 'Some day' }),
    { marks: [{ day: '${local(1)}', title: 'Day off', class: 'yellow' }] }))`
  const issues = [
    issue(1, 'Payment', local(2)),
    issue(2, 'Broken path', local(-3)),
    issue(3, 'Release', local(9))
  ]
  for (const width of [900, 640, 380]) {
    const { page, problems, flaws, said } = await open(t, script, issues, width)
    assert.deepEqual([problems, flaws], [[], []], String(width))
    const labels = page.locator('.t-axis .t-track > :visible')
    await expect(labels.filter({ hasText: 'Day off' })).toHaveCount(1)
    await expect(labels.filter({ hasText: /^(Today|오늘)$/ })).toHaveCount(1)
    const boxes = await labels.evaluateAll((all) => all.map((e) => e.getBoundingClientRect().toJSON()))
    boxes.sort((a, b) => a.left - b.left)
    for (let i = 1; i < boxes.length; i++) assert(boxes[i].left >= boxes[i - 1].right + 7, String(width))
    // A deadline lies on its day, late ones on the other side of today.
    const left = (place) => place.evaluate((e) => e.getBoundingClientRect().left)
    const x = (title) => left(page.locator('.t-time > *', { hasText: title }).locator('.t-point'))
    const now = await left(page.locator('.t-now').first())
    const days = [await x('Broken path'), now, await x('Payment'), await x('Release')]
    assert.deepEqual(
      days,
      days.toSorted((a, b) => a - b)
    )
    // What has no day says so instead of looking like a mistake.
    const undated = page.locator('.t-time > *', { hasText: 'Some day' })
    await expect(undated.locator('.t-track')).toHaveText('마감일 없음')
    await expect(undated.locator('.t-now')).toHaveCount(0)
    await page.locator('.t-time > button').first().click()
    await expect.poll(async () => (await said('open')).map((m) => m.value.issue)).toEqual([1])
  }
})

const board = `const { h, show, keep } = aibo
const state = keep({ notes: [], calm: true })
show(() => [
  h('form.line', { onsubmit: (e) => { e.preventDefault(); const text = e.target.elements.text.value; state.notes.push({ id: text, text, votes: 0 }) } },
    h('input', { name: 'text', ariaLabel: 'Note' }), h('button', { type: 'submit' }, 'Add')),
  h('.rows', state.notes.map((n) =>
    h('div', h('.main', n.text), h('button', { onclick: () => { n.votes++ } }, 'Votes ' + n.votes),
      h('button', { onclick: () => { state.notes = state.notes.filter((x) => x !== n) } }, 'Delete')))),
  h('p', state.calm ? 'Calm' : 'Loud')
])`

test('View · what somebody enters is kept by itself, here and on the other device', async (t) => {
  const { page, change, keeps, problems } = await open(t, board, [])
  const notes = page.locator('.main')
  await page.getByLabel('Note').click()
  for (const text of ['one', 'two', 'three']) {
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  await expect(notes).toHaveText(['one', 'two', 'three'])
  const votes = (n) => page.getByRole('button', { name: /Votes/ }).nth(n)
  await votes(1).click()
  await votes(1).click()
  await expect(votes(1)).toHaveText('Votes 2')
  await page.getByRole('button', { name: 'Delete' }).first().click()
  await expect(notes).toHaveText(['two', 'three'])
  const note = (id, votes = 0) => ({ id, text: id, votes })
  const now = { notes: [note('two', 2), note('three')], calm: true }
  await expect.poll(keeps).toEqual(now)

  // The phone added one and took one away, while this one was at work on the third.
  const there = { ...now, notes: [note('three'), note('phone')] }
  await page.evaluate((there) => {
    window.kept = there
    window.moved = true
    document.querySelectorAll('.rows button')[2].click()
  }, there)
  await change([])
  await expect(notes).toHaveText(['three', 'phone'])
  await expect.poll(keeps).toEqual({ ...now, notes: [note('three', 1), note('phone')] })

  // Without a connection it goes on, and what was done meanwhile arrives later.
  await page.evaluate(() => (window.cut = true))
  await votes(1).click()
  await expect(votes(1)).toHaveText('Votes 1')
  await page.waitForTimeout(400)
  assert.equal((await keeps()).notes[1].votes, 0)
  await page.evaluate(() => (window.cut = false))
  await expect.poll(async () => (await keeps()).notes[1].votes).toBe(1)
  assert.deepEqual(problems, [])
})

test('View · what was kept comes back, also into a page that knows more', async (t) => {
  const kept = { notes: [{ id: 'a', text: 'from before', votes: 3 }] }
  const { page, keeps, said } = await open(t, board, [], 640, { kept })
  await expect(page.locator('.main')).toHaveText(['from before'])
  await expect(page.locator('p')).toHaveText('Calm')
  // Looking at it changes nothing.
  assert.deepEqual([await keeps(), await said('save')], [kept, []])
  await page.getByRole('button', { name: 'Votes 3' }).click()
  await expect.poll(keeps).toEqual({ notes: [{ ...kept.notes[0], votes: 4 }], calm: true })

  for (const [script, kept, expected] of [
    [board, ['a list'], /another shape than keep\(\) begins with: \["a list"\]/],
    [`const a = aibo.keep([]); const b = aibo.keep({}); aibo.show(() => 'x')`, null, /once in a view/]
  ]) {
    const { problems, keeps } = await open(t, script, [], 640, { kept, wrong: true })
    assert.match(problems.join(), expected)
    // Nobody loses what stood there.
    assert.deepEqual(await keeps(), kept)
  }
})

test('View · what was removed comes back with one press, and any step with the keyboard', async (t) => {
  const { page, change, keeps, problems } = await open(t, board, [])
  const notes = page.locator('.main')
  const field = page.getByLabel('Note')
  const undo = page.getByRole('button', { name: /^(Undo|실행 취소)$/ })
  await field.click()
  for (const text of ['one', 'two', 'three']) {
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  await expect(notes).toHaveText(['one', 'two', 'three'])
  await expect(undo).toBeHidden()

  // It is offered where the person pressed, and the note comes back to its place. What was written on
  // the phone in the meantime stays.
  const second = page.getByRole('button', { name: 'Delete' }).nth(1)
  const at = await second.boundingBox()
  await second.click()
  await expect(notes).toHaveText(['one', 'three'])
  await expect(page.getByRole('status')).toContainText(/Removed|지웠어요/)
  const box = await undo.boundingBox()
  assert(Math.abs(box.y - at.y) < 60 && box.x + box.width <= 640, JSON.stringify([at, box]))
  await expect.poll(async () => (await keeps()).notes.length).toBe(2)
  const there = await keeps()
  await page.evaluate(
    (there) => {
      window.kept = there
    },
    { ...there, notes: [...there.notes, { id: 'phone', text: 'phone', votes: 0 }] }
  )
  await change([])
  await expect(notes).toHaveText(['one', 'three', 'phone'])
  await undo.click()
  await expect(notes).toHaveText(['one', 'two', 'three', 'phone'])
  await expect(undo).toBeHidden()
  await expect
    .poll(async () => (await keeps()).notes.map((n) => n.id).join())
    .toBe('one,two,three,phone')

  // Every other step goes back with the keyboard, and forward again. A text field keeps its own undo.
  const votes = page.getByRole('button', { name: /Votes/ }).first()
  await votes.click()
  await votes.click()
  await expect(votes).toHaveText('Votes 2')
  await expect(undo).toBeHidden()
  await page.keyboard.press('Control+z')
  await expect(votes).toHaveText('Votes 1')
  await page.keyboard.press('Control+z')
  await expect(votes).toHaveText('Votes 0')
  await page.keyboard.press('Control+Shift+z')
  await expect(votes).toHaveText('Votes 1')
  await field.click()
  await page.keyboard.type('half')
  await page.keyboard.press('Control+z')
  await page.keyboard.type('new')
  await expect(votes).toHaveText('Votes 1')
  await expect.poll(async () => (await keeps()).notes[0].votes).toBe(1)
  assert.deepEqual(problems, [])
})

test('View · what was typed or slid goes back in one step', async (t) => {
  const { page, keeps, problems } = await open(
    t,
    `const { h, show, keep } = aibo
    const state = keep({ about: 'Before', much: 10, marks: { a: 1, b: 2, c: 3 } })
    show(() => [
      h('textarea', { ariaLabel: 'About', value: state.about, oninput: (e) => { state.about = e.target.value } }),
      h('input', { type: 'range', ariaLabel: 'Much', value: state.much, oninput: (e) => { state.much = +e.target.value } }),
      h('button', { onclick: () => { state.marks = {} } }, 'Clear'),
      h('p', state.about + '/' + state.much + '/' + Object.keys(state.marks).length)])`,
    []
  )
  const seen = page.locator('p')
  await page.getByLabel('About').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' and after', { delay: 15 })
  await expect(seen).toHaveText('Before and after/10/3')
  const slider = await page.getByLabel('Much').boundingBox()
  await page.mouse.move(slider.x + slider.width * 0.1, slider.y + slider.height / 2)
  await page.mouse.down()
  await page.mouse.move(slider.x + slider.width * 0.9, slider.y + slider.height / 2, { steps: 9 })
  await page.mouse.up()
  await expect(seen).toHaveText(/after\/(8|9)\d\/3$/)
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(seen).toHaveText(/\/0$/)
  await expect(page.getByRole('status')).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(seen).toHaveText(/\/3$/)
  await expect(page.getByRole('status')).toBeHidden()
  await page.keyboard.press('Control+z')
  await expect(seen).toHaveText('Before and after/10/3')
  await page.keyboard.press('Control+z')
  await expect(seen).toHaveText('Before/10/3')
  await expect(page.getByLabel('About')).toHaveValue('Before')
  await expect.poll(keeps).toEqual({ about: 'Before', much: 10, marks: { a: 1, b: 2, c: 3 } })
  assert.deepEqual(problems, [])
})

test('View · parts keep one distance wherever they stand, and take no name from the page', async (t) => {
  const { page } = await open(
    t,
    `const { h, show } = aibo
    const two = () => [h('section', 'one'), h('section', 'two')]
    show(() => [h('.cols', { '--min': '400px', id: 'cols' }, two()), h('div', { id: 'plain' }, two()),
      h('div', { id: 'grid', style: 'display:grid;gap:10px' }, two()),
      h('p', { id: 'own' }, h('span.value.empty', '–'))])`,
    []
  )
  const between = (id) =>
    page.locator('#' + id).evaluate((e) => {
      const [a, b] = [...e.querySelectorAll('section')].map((s) => s.getBoundingClientRect())
      return Math.round(b.top - a.bottom)
    })
  assert.deepEqual(await Promise.all(['cols', 'plain', 'grid'].map(between)), [20, 28, 10])
  assert.equal(await page.locator('.value').evaluate((e) => getComputedStyle(e).padding), '0px')
})

test('View · the parts answer to their names, and a page may take a name for itself', async (t) => {
  // It is easily forgotten to take one of them out of aibo, and then nothing at all was drawn.
  const plain = await open(
    t,
    `const { h, show } = aibo
    show(() => [h('p', day('2026-12-26')), timeline([{ title: 'Release', to: '2026-12-27' }])])`,
    []
  )
  await expect(plain.page.locator('p')).toHaveText('12월 26일 (토)')
  await expect(plain.page.locator('.t-time')).toContainText('Release')
  const own = await open(
    t,
    `function day() { return 'mine' }
    let when = 3
    show(() => h('p', day(), ' ', when, ' ', typeof aibo.when))`,
    []
  )
  await expect(own.page.locator('p')).toHaveText('mine 3 function')
  assert.doesNotMatch(pageOf('<p>From before the parts</p>', 'key'), /defineProperty\(window/)
})

test('View · a page that writes while it draws comes to rest', async (t) => {
  const { page, keeps } = await open(
    t,
    `const { show, keep } = aibo
    window.drawn = 0
    const state = keep({ seen: 0 })
    show(async () => { await aibo.data('issues'); window.drawn++; state.seen = Date.now(); return 'Here' })`,
    []
  )
  await page.waitForTimeout(500)
  assert.equal(await page.evaluate(() => window.drawn), 1)
  assert((await keeps()).seen > 0)
})

const lanes = `const { h, show, keep } = aibo
const state = keep({ tasks: ['a', 'b', 'c', 'd'].map((id) => ({ id, lane: 'Now' })) })
show(() => h('.cols', { '--min': '150px' }, ['Now', 'Later', 'Never'].map((lane) =>
  h('section', { ariaLabel: lane, drop: (id, before) => {
      const task = state.tasks.find((x) => x.id === id), rest = state.tasks.filter((x) => x !== task)
      task.lane = lane
      rest.splice(before ? rest.findIndex((x) => x.id === before) : rest.length, 0, task)
      state.tasks = rest
    } },
    h('h2', lane),
    h('.stack', { style: 'min-height:60px' }, state.tasks.filter((x) => x.lane === lane).map((x) =>
      h('button.card', { drag: x.id, onclick: () => aibo.open({ issue: x.id }) }, 'Task ' + x.id)))))))`

test('View · things are carried with the mouse, a finger or the keyboard', async (t) => {
  const order = (page) =>
    page.evaluate(() =>
      [...document.querySelectorAll('section')].map((s) =>
        [...s.querySelectorAll('.card')].map((c) => c.textContent.at(-1)).join('')
      )
    )
  const place = (page, name) => page.getByRole('button', { name: 'Task ' + name }).boundingBox()
  const middle = (b) => [b.x + b.width / 2, b.y + b.height / 2]

  const mouse = await open(t, lanes, [])
  const { page } = mouse
  const carry = async (name, x, y) => {
    await page.mouse.move(...middle(await place(page, name)))
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 6 })
  }
  // Among its neighbours, the line shows where it will come to lie.
  const third = await place(page, 'c')
  await carry('a', third.x + 30, third.y + 4)
  const line = await page.locator('[data-gap]').boundingBox()
  assert(Math.abs(line.y - third.y) < 8, JSON.stringify([line, third]))
  await page.mouse.up()
  await expect.poll(() => order(page)).toEqual(['bacd', '', ''])
  // Into an empty one, and what is dropped is a wish even when the carrying took long.
  const later = await page.getByRole('region', { name: 'Later' }).boundingBox()
  await carry('c', later.x + 40, later.y + 50)
  await expect(page.locator('[data-there]')).toHaveCount(1)
  await page.waitForTimeout(5300)
  await page.mouse.up()
  await expect.poll(() => order(page)).toEqual(['bad', 'c', ''])
  assert.equal((await mouse.said('save')).at(-1).pressed, true)
  await expect
    .poll(async () => (await mouse.keeps()).tasks.map((x) => x.id + x.lane[0]).join())
    .toBe('bN,aN,dN,cL')
  // Escape and letting go beside everything change nothing, and nothing was opened by carrying.
  await carry('b', later.x + 40, later.y + 50)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await carry('b', later.x + 40, 490)
  await page.mouse.up()
  assert.deepEqual(await order(page), ['bad', 'c', ''])
  await expect(page.locator('[data-carried],[data-held],[data-there],[data-gap]')).toHaveCount(0)
  // Side by side they are all as long as the longest, and a little beside is still meant for it.
  const never = await page.getByRole('region', { name: 'Never' }).boundingBox()
  const last = await place(page, 'd')
  await carry('b', never.x + 40, last.y + 30)
  await page.mouse.up()
  await expect.poll(() => order(page)).toEqual(['ad', 'c', 'b'])
  const now = await page.getByRole('region', { name: 'Now' }).boundingBox()
  await carry('b', now.x + now.width + 6, now.y + now.height + 20)
  await page.mouse.up()
  await expect.poll(() => order(page)).toEqual(['adb', 'c', ''])
  await carry('b', ...middle(await place(page, 'a')))
  await page.mouse.move((await place(page, 'a')).x + 30, (await place(page, 'a')).y + 3)
  await page.mouse.up()
  await expect.poll(() => order(page)).toEqual(['bad', 'c', ''])
  assert.deepEqual(await mouse.said('open'), [])
  await page.mouse.click(...middle(await place(page, 'd')))
  await expect.poll(async () => (await mouse.said('open')).map((m) => m.value.issue)).toEqual(['d'])

  // With the keyboard the space bar takes it and puts it down, and it keeps the focus.
  const d = page.getByRole('button', { name: 'Task d' })
  await d.focus()
  await page.keyboard.press(' ')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press(' ')
  await expect.poll(() => order(page)).toEqual(['ba', 'c', 'd'])
  await expect(d).toBeFocused()
  await page.keyboard.press(' ')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Escape')
  await page.keyboard.press(' ')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect.poll(() => order(page)).toEqual(['ba', 'dc', ''])
  assert.equal((await mouse.said('open')).length, 1)
  assert.deepEqual(mouse.problems, [])

  // A finger has to rest on it first. Without that it scrolls, and a tap opens.
  const touch = await open(t, lanes, [], 640, { finger: true })
  const keys = await touch.page.context().newCDPSession(touch.page)
  const finger = (type, x, y) =>
    keys.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }]
    })
  const slide = async (rest) => {
    const [x, y] = middle(await place(touch.page, 'a'))
    await finger('touchStart', x, y)
    await touch.page.waitForTimeout(rest)
    for (let i = 1; i <= 6; i++) await finger('touchMove', x + (230 * i) / 6, y + (20 * i) / 6)
    await finger('touchEnd')
  }
  await slide(20)
  await touch.page.waitForTimeout(350)
  assert.deepEqual(await order(touch.page), ['abcd', '', ''])
  await slide(350)
  await expect.poll(() => order(touch.page)).toEqual(['bcd', 'a', ''])
  assert.deepEqual(await touch.said('open'), [])
  await touch.page.touchscreen.tap(...middle(await place(touch.page, 'b')))
  await expect.poll(async () => (await touch.said('open')).map((m) => m.value.issue)).toEqual(['b'])
  assert.deepEqual(touch.problems, [])
})

test('View · who does what in a week: every bar readable, what lies outside named at the edge', async (t) => {
  const script = `const { h, show, timeline } = aibo
  show(() => timeline([
    { title: 'Seoyun', note: '3', items: [
      { title: 'Release for everybody', from: '${local(1)}', to: '${local(1)}', onclick: () => aibo.open({ issue: 'r' }) },
      { title: 'Privacy notice', note: 'needs a lawyer', from: '${local(0)}', to: '${local(2)}', class: 'yellow' },
      { title: 'Broken path on the map of the evening walk', to: '${local(-3)}', class: 'red' },
      { title: 'Store pictures', from: '${local(4)}', to: '${local(9)}' }] },
    { title: 'Minsu', items: [{ title: 'Payment', from: '${local(-5)}', to: '${local(12)}', class: 'green' }, { title: 'Someday' }, { title: 'New sign-in' }, { title: 'After that', to: '${local(8)}' }] },
    { title: 'Harin', note: 'free', items: [] }
  ], { from: '${local(0)}', to: '${local(4)}', marks: [{ day: '${local(3)}', title: 'Day off' }] }))`
  for (const width of [900, 640, 380]) {
    const { page, problems, flaws, said } = await open(t, script, [], width)
    assert.deepEqual([problems, flaws], [[], []], String(width))
    const rows = page.locator('.t-many')
    await expect(rows).toHaveCount(3)
    for (const row of await rows.all()) {
      const boxes = await row.evaluate((row) => {
        const track = row.querySelector('.t-track').getBoundingClientRect()
        return [...row.querySelectorAll('.t-task')].map((e) => {
          const r = e.getBoundingClientRect()
          return { l: r.left - track.left, r: r.right - track.right, t: r.top, b: r.bottom, w: r.width }
        })
      })
      for (const [i, a] of boxes.entries()) {
        assert(a.l > -1 && a.r < 1 && a.w > 40, JSON.stringify([width, a]))
        for (const b of boxes.slice(i + 1))
          assert(
            a.b <= b.t || b.b <= a.t || Math.abs(a.l - b.l) + 1 >= Math.min(a.w, b.w),
            String(width)
          )
      }
    }
    const task = (name) => page.locator('.t-task', { hasText: name })
    // One day is one day wide, however long its name.
    const day = await page
      .locator('.t-track')
      .nth(1)
      .evaluate((e) => e.clientWidth / 5)
    const band = await task('Release')
      .locator('i')
      .evaluate((e) => e.getBoundingClientRect().width)
    assert(Math.abs(band - day) < 2, String([band, day]))
    await expect(task('Broken path')).toContainText('‹')
    // Nothing is cut off as long as there is room for it.
    if (width > 600)
      assert(
        await task('Broken path')
          .locator('b')
          .evaluate((e) => e.scrollWidth <= e.clientWidth),
        String(width)
      )
    await expect(task('After that')).toContainText('›')
    for (const name of ['Broken path', 'After that', 'Someday'])
      await expect(task(name).locator('i')).toHaveCount(0)
    await task('Release').click()
    await expect.poll(async () => (await said('open')).map((m) => m.value.issue)).toEqual(['r'])
  }
})

const memo = `const { h, show, keep } = aibo
const state = keep({ notes: [], memo: '' })
show(() => [
  h('textarea', { ariaLabel: 'Memo', value: state.memo, oninput: (e) => { state.memo = e.target.value } }),
  h('.rows', state.notes.map((n) => h('button', { onclick: () => { n.done = !n.done } }, n.id + (n.done ? ' done' : '')))),
  h('button', { onclick: () => state.notes.push({ id: 'here' }) }, 'Add'),
  h('p', 'end')])`
const elsewhere = (page, value) => page.evaluate((value) => void (window.kept = value), value)

test('View · C2: a save that comes too late is joined with what is there', async (t) => {
  const { page, keeps, problems } = await open(t, memo, [])
  await page.evaluate(() => void (window.moved = true))
  await elsewhere(page, { notes: [{ id: 'phone' }], memo: '' })
  await page.getByRole('button', { name: 'Add' }).click()
  await expect.poll(async () => (await keeps()).notes.map((n) => n.id).sort()).toEqual(['here', 'phone'])
  await expect(page.getByRole('status')).toBeHidden()
  assert.deepEqual(problems, [])
})

test('View · C2: undo after typing leaves what another device added meanwhile', async (t) => {
  const { page, change, keeps } = await open(t, memo, [], 640, { kept: { notes: [], memo: '' } })
  await page.getByLabel('Memo').click()
  await page.keyboard.type('ab')
  await expect.poll(async () => (await keeps()).memo).toBe('ab')
  await elsewhere(page, { notes: [{ id: 'phone' }], memo: 'ab' })
  await change([])
  await expect(page.locator('.rows button')).toHaveText(['phone'])
  await page.keyboard.type('cd')
  await page.getByText('end').click()
  await page.keyboard.press('Control+z')
  await expect.poll(keeps).toEqual({ notes: [{ id: 'phone' }], memo: '' })
})

test('View · a press counts when news arrives while the button is held', async (t) => {
  const { page, change, keeps } = await open(t, memo, [], 640, {
    kept: { notes: [{ id: 'first' }], memo: '' }
  })
  const box = await page.getByRole('button', { name: 'first' }).boundingBox()
  await page.mouse.move(box.x + 5, box.y + 5)
  await page.mouse.down()
  await elsewhere(page, { notes: [{ id: 'phone' }, { id: 'first' }], memo: 'hi' })
  await change([])
  await page.waitForTimeout(150)
  await page.mouse.up()
  await expect.poll(keeps).toEqual({ notes: [{ id: 'phone' }, { id: 'first', done: true }], memo: 'hi' })
  await expect(page.locator('.rows button')).toHaveText(['phone', 'first done'])
})

test('View · a new version with another shape writes over nothing that was saved', async (t) => {
  for (const kept of [[{ id: 'a' }], { notes: { a: 1 }, memo: '' }]) {
    const { page, keeps, said, problems } = await open(t, memo, [], 640, { kept, wrong: true })
    await expect(page.getByRole('status')).toHaveText('지금은 여기에 적은 것을 저장할 수 없어요.')
    await page.getByLabel('Memo').fill('new')
    await page.waitForTimeout(500)
    assert.deepEqual([await keeps(), await said('save')], [kept, []])
    assert.match(problems.join(), /another shape than keep\(\)/)
    // The phone leaves the telling to the view.
    assert(isAboutKeeping({ type: 'problem', value: problems[0] }))
  }
})

test('View · C6: it says that nothing is saved, until it is again', async (t) => {
  const { page, keeps } = await open(t, memo, [], 640, { wrong: true })
  const line = page.getByRole('status')
  await page.evaluate(() => void (window.cut = true))
  await page.getByLabel('Memo').fill('offline')
  await expect(line).toHaveText('아직 저장하지 못했어요. 다시 시도하고 있어요.')
  // It stands above the page and takes no place of anything that can be pressed.
  const [above, field] = [await line.boundingBox(), await page.getByLabel('Memo').boundingBox()]
  assert(above.y + above.height <= field.y, JSON.stringify([above, field]))
  await page.evaluate(() => void (window.cut = false))
  await expect(line).toBeHidden()
  assert.equal((await keeps()).memo, 'offline')

  await page.evaluate(() => void (window.room = 100))
  await page.getByLabel('Memo').fill('x'.repeat(200))
  await expect(line).toHaveText('저장할 수 있는 양을 넘었어요. 일부를 지우면 저장돼요.')
  await page.getByLabel('Memo').fill('short')
  await expect(line).toBeHidden()
  await expect.poll(async () => (await keeps()).memo).toBe('short')
})
