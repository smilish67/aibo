// Linux: run node test/local-pages.mjs in apps/desktop/native after the desktop Vite build.
// A web page in the project folder, in the real app: with what lies beside it, anew when its files
// change, and never at the cost of what somebody has entered in it.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { alone, install, isolate, isolated, open, stage } from './local-app.mjs'

if (!isolated) await isolate('local-pages')
else test('local desktop · H7: a page of the project folder is a page', { timeout: 200000 }, journey)

const html = (title) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<link rel="stylesheet" href="style.css">
<h1>${title}</h1>
<label>메뉴 <input id="menu"></label>
<button id="add">넣기</button>
<ul id="list"></ul>
<fieldset><input type="checkbox"><select><option>점심<option>저녁</select><textarea></textarea></fieldset>
<output></output>
<div style="height:3000px"></div>
<script src="app.js"></script>`
const script = (mark) => `document.body.dataset.mark = '${mark}'
const list = JSON.parse(localStorage.getItem('menus') ?? '[]')
const draw = () => (document.getElementById('list').innerHTML = list.map((one) => '<li>' + one).join(''))
document.getElementById('add').onclick = () => {
  list.push(document.getElementById('menu').value)
  localStorage.setItem('menus', JSON.stringify(list))
  draw()
}
draw()
const [spicy, meal, note] = document.querySelectorAll('fieldset > *')
const tell = () => (document.querySelector('output').textContent = [spicy.checked, meal.value, note.value].join())
spicy.onchange = meal.onchange = note.oninput = tell`

async function journey(t) {
  alone()
  await install('agy', '../../core/test/stand-in-aibo.cjs')
  const bundle = await stage()
  let { host, page } = await open(bundle)
  t.after(() => host.close().catch(() => {}))
  const folder = join(process.env.HOME, 'Aibo', '내 작업')
  const put = (name, text) => writeFile(join(folder, name), text)
  await mkdir(folder, { recursive: true })
  await put('index.html', html('점심 메뉴'))
  await put('style.css', 'h1 { color: rgb(1, 2, 3) }')
  await put('app.js', script('first'))

  async function ask(...steps) {
    const answered = new Promise((done) => {
      for (const event of ['requestfinished', 'requestfailed'])
        page.on(event, (r) => r.url().endsWith('/instructions') && done())
    })
    await page.getByLabel('아이보에게 질문', { exact: true }).fill(JSON.stringify(steps))
    await page.keyboard.press('Enter')
    await answered
  }
  const spoken = () =>
    page.evaluate(async () => {
      const get = async (path) => (await fetch('/api/workspaces' + path)).json()
      const [w] = await get('')
      const [p] = await get('/' + w.id + '/projects')
      const { text } = (await get('/' + w.id + '/projects/' + p.id + '/conversation')).at(-1)
      return text
        .split('\n')
        .filter((row) => row.startsWith('{'))
        .map((row) => JSON.parse(row))
    })
  /** The page in the browser, for the person or the copy of Aibo. */
  const inPage = (code, copy = false) =>
    host.evaluate(
      async ({ webContents }, { code, copy }) => {
        const wc = webContents
          .getAllWebContents()
          .find(
            (w) =>
              /^http:\/\/(try\.)?[0-9a-f]{20}\.localhost/.test(w.getURL()) &&
              w.getURL().includes('//try.') === copy
          )
        return wc && wc.executeJavaScript(code)
      },
      { code, copy }
    )
  const keys = (text) =>
    host.evaluate(({ webContents }, text) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => /^http:\/\/[0-9a-f]{20}\.localhost/.test(w.getURL()))
      wc.focus()
      for (const keyCode of text)
        for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode })
    }, text)
  const tab = () =>
    page.getByTestId('project-tab-bar').getByRole('tab', { name: '점심 메뉴', exact: true })

  await t.test('it opens with the look and the script that lie beside it', async () => {
    await ask(['open', { thing: 'index.html' }])
    await expect(tab()).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => inPage('document.body.dataset.mark')).toBe('first')
    await expect(page.getByLabel('웹 주소', { exact: true })).toHaveValue('index.html')
    assert.equal(await inPage(`getComputedStyle(document.querySelector('h1')).color`), 'rgb(1, 2, 3)')
  })

  await t.test('what is being typed is not taken away when a file changes', async () => {
    await inPage(`document.getElementById('menu').focus(), scrollTo(0, 40), window.first = true`)
    let typed = ''
    for (let i = 0; i < 24; i++) {
      if (i === 6) await put('app.js', script('second'))
      await keys('a')
      typed += 'a'
      await page.waitForTimeout(250)
    }
    assert.equal(await inPage('window.first'), true, 'it is still the page they are typing in')
    // They pause, and it comes anew by itself, with what they had typed and where they were.
    await expect.poll(() => inPage('document.body.dataset.mark'), { timeout: 9000 }).toBe('second')
    await expect.poll(() => inPage(`document.getElementById('menu').value`)).toBe(typed)
    assert.equal(await inPage('scrollY'), 40)
  })

  await t.test('so is what they ticked and chose, and they write on where they were', async () => {
    await inPage(`(() => {
      const [spicy, meal, note] = document.querySelectorAll('fieldset > *')
      spicy.click()
      meal.value = '저녁'
      for (const name of ['input', 'change']) meal.dispatchEvent(new Event(name, { bubbles: true }))
      note.focus()
    })()`)
    await keys('note')
    await put('style.css', 'h1 { color: rgb(4, 5, 6) }')
    const look = `getComputedStyle(document.querySelector('h1')).color`
    await expect.poll(() => inPage(look), { timeout: 9000 }).toBe('rgb(4, 5, 6)')
    const told = `document.querySelector('output').textContent`
    await expect.poll(() => inPage(told)).toBe('true,저녁,note')
    await keys('s')
    await expect.poll(() => inPage(told)).toBe('true,저녁,notes')
  })

  await t.test('one long line that is drawn, or a thing that is carried, keeps the page', async () => {
    const mouse = (type, x, y) =>
      host.evaluate(
        ({ webContents }, event) =>
          webContents
            .getAllWebContents()
            .find((w) => /^http:\/\/[0-9a-f]{20}\.localhost/.test(w.getURL()))
            .sendInputEvent(event),
        {
          type,
          x,
          y,
          button: 'left',
          clickCount: 1,
          ...(type === 'mouseMove' && { modifiers: ['leftButtonDown'] })
        }
      )
    await inPage('window.first = true, scrollTo(0, 400)')
    await mouse('mouseDown', 60, 200)
    await put('style.css', 'h1 { color: rgb(7, 8, 9) }')
    for (let i = 0; i < 20; i++) {
      await mouse('mouseMove', 60 + i, 200)
      await page.waitForTimeout(250)
    }
    assert.equal(await inPage('window.first'), true)
    await mouse('mouseUp', 80, 200)
    const look = `getComputedStyle(document.querySelector('h1')).color`
    await expect.poll(() => inPage(look), { timeout: 9000 }).toBe('rgb(7, 8, 9)')
  })

  await t.test('what they wrote goes where it belongs in the new page, or nowhere', async () => {
    const row = (name, price = '') => `<tr><td>${name}<td><input value="${price}"></tr>`
    const write = (rows, more = '') =>
      put(
        'index.html',
        `<!doctype html><meta charset="utf-8"><title>점심 메뉴</title>${more}<table>${rows.join('')}</table>
        <div contenteditable><b>메모</b>: </div><p contenteditable>처음 말</p><input type="password">`
      )
    await write([row('사과', '1'), row('배', '2')])
    await expect.poll(() => inPage(`document.querySelectorAll('td').length`), { timeout: 9000 }).toBe(4)
    const type = async (where, text) => {
      await inPage(`{
        const it = document.querySelector('${where}')
        it.focus()
        if (it.isContentEditable) getSelection().selectAllChildren(it), getSelection().collapseToEnd()
      }`)
      await keys(text)
    }
    const all = `[...document.querySelectorAll('td:first-child')].map((it) => it.textContent + '=' + it.nextSibling.firstChild.value).join()`
    const written = `[...document.querySelectorAll('[contenteditable]')].map((it) => it.textContent.trim()).join('/')`
    await inPage(`document.querySelectorAll('input')[1].focus()`)
    await keys('9')
    await type('p', 'abc')
    await type('div', 'milk')
    await inPage(`getSelection().modify('move', 'backward', 'character')`)
    assert.match(await inPage(written), /메모: ?milk\/처음 말abc/)
    // A row comes in above, one part of the page has new words, and what they wrote stays with its own.
    await put('app.js', script('third'))
    await write([row('감', '7'), row('사과', '1'), row('배', '2')], '<h2>과일</h2>')
    await expect.poll(() => inPage(all), { timeout: 9000 }).toMatch(/감=7,사과=1,배=(29|92)/)
    await expect.poll(() => inPage(written)).toMatch(/메모: ?milk\/처음 말abc/)
    await keys('X')
    assert.match(await inPage(written), /메모: ?milXk/)
    // The row is gone, and so is what stood in it.
    await write(
      [row('감', '7'), row('귤', '1')],
      '<h2>과일</h2><script>document.body.dataset.mark = "fourth"</script>'
    )
    await expect.poll(() => inPage('document.body.dataset.mark'), { timeout: 9000 }).toBe('fourth')
    await page.waitForTimeout(500)
    assert.equal(await inPage(all), '감=7,귤=1')
    // A password cannot be put back, so the page waits for it.
    await type('input[type=password]', 'pw')
    await write([row('감', '8')])
    await page.waitForTimeout(6000)
    assert.equal(await inPage(all), '감=7,귤=1')
    await inPage(`document.querySelector('input[type=password]').value = ''`)
    await expect.poll(() => inPage(all), { timeout: 9000 }).toBe('감=8')
  })

  await t.test('a page that keeps itself does not come anew again and again', async () => {
    await put(
      'sw.js',
      `addEventListener('install', () => skipWaiting())
      addEventListener('activate', (event) => event.waitUntil(clients.claim()))
      addEventListener('fetch', (event) => event.request.mode === 'navigate' &&
        event.respondWith(caches.open('all').then(async (all) => (await all.match(event.request)) ??
          fetch(event.request).then((page) => all.put(event.request, page.clone()).then(() => page)))))`
    )
    const count = `<script>sessionStorage.times = 1 + +(sessionStorage.times ?? 0)
      navigator.serviceWorker.register('/sw.js')</script>`
    await put('index.html', html('점심 메뉴') + count)
    await expect.poll(() => inPage('!!navigator.serviceWorker.controller'), { timeout: 9000 }).toBe(true)
    await inPage('location.reload()')
    await page.waitForTimeout(1500)
    const times = Number(await inPage('sessionStorage.times'))
    await put('index.html', html('점심 메뉴') + count + '<i>new</i>')
    await page.waitForTimeout(7000)
    assert.ok(Number(await inPage('sessionStorage.times')) <= times + 1)
    await inPage(
      `navigator.serviceWorker.getRegistrations().then((all) => Promise.all(all.map((one) => one.unregister()))).then(() => caches.delete('all'))`
    )
    await put('index.html', html('점심 메뉴'))
    await inPage('location.reload()')
    await expect.poll(() => inPage(`!!document.getElementById('menu')`)).toBe(true)
  })

  await t.test('what Aibo tries out stays in its own copy', async () => {
    await inPage(
      `document.getElementById('menu').value = '김치찌개', document.getElementById('add').click()`
    )
    const look = ['look_at_page', { file: 'index.html' }]
    await ask(look, ['wait', 200])
    const [{ page: seen }] = await spoken()
    assert.match(seen, /^page \w{6} · "점심 메뉴"/)
    assert.doesNotMatch(seen, /김치찌개/)
    const number = (words) => Number(new RegExp('\\[(\\d+) [^\\]]*' + words).exec(seen)[1])
    const steps = [
      { do: 'type', on: number('메뉴'), text: '시험' },
      { do: 'click', on: number('넣기') }
    ]
    await ask(look, ['use_page', { page: 'last', steps }], ['wait', 200])
    assert.match((await spoken())[1].message, /2\. ok/)
    await expect.poll(() => inPage('1', true), 'nothing of it is left').toBe(undefined)
    assert.equal(await inPage(`document.getElementById('list').textContent`), '김치찌개')
    await inPage('location.reload()')
    await expect.poll(() => inPage(`document.getElementById('list').textContent`)).toBe('김치찌개')
  })

  await t.test('after a restart it is there again, with what was entered', async () => {
    const before = await inPage('location.href')
    await page.waitForTimeout(800)
    await host.close()
    ;({ host, page } = await open(bundle))
    await tab().click()
    await expect.poll(() => inPage(`document.getElementById('list')?.textContent`)).toBe('김치찌개')
    assert.equal(await inPage('location.href'), before)
  })
}
