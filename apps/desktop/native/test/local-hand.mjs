// Linux: run node test/local-hand.mjs in apps/desktop/native after the desktop Vite build.
// Aibo uses the web in the real app: beside the person, in front of them, and only as far as they say.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { alone, install, isolate, isolated, open, stage } from './local-app.mjs'

if (!isolated) await isolate('local-hand')
else
  test(
    'local desktop · Aibo uses web pages where the person can follow and take over',
    { timeout: 120000 },
    journey
  )

/** A few small sites on one server. Those with a name of their own set a cookie for signed-in people. */
async function sites(t) {
  const calls = []
  const server = createServer((req, res) => {
    const host = req.headers.host.split(':')[0]
    if (req.method === 'POST') {
      calls.push(host + req.url)
      return res.writeHead(204).end()
    }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      ...(host === '127.0.0.1' ? {} : { 'set-cookie': 'session=1; HttpOnly; Path=/' })
    })
    res.end(`<!doctype html><title>${host === '127.0.0.1' ? '연습장' : host}</title>
      <body style="font:16px system-ui;padding:40px"><h1>장바구니</h1>
      <label>이름 <input id="who"></label>
      <button onclick="out.textContent = 'n=' + ++n">하나 더</button>
      <button onclick="fetch('/delete', { method: 'POST' }); out.textContent = '지웠어요'">삭제</button>
      <a href="/more" target="_blank">자세히</a>
      <p id="out">n=0</p><script>let n = 0; const out = document.getElementById('out')</script>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const at = (host) => 'http://' + host + ':' + server.address().port
  return { at, calls }
}

async function journey(t) {
  alone()
  // What Aibo does is written in the words of the user.
  await install('agy', '../../core/test/stand-in-aibo.cjs')
  const { at, calls } = await sites(t)
  const { host, page } = await open(await stage(), {}, ['--host-resolver-rules=MAP *.example 127.0.0.1'])
  t.after(() => host.close().catch(() => {}))
  const shots = process.env.AIBO_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  // A page of the browser lies over the window, so only the whole screen shows both.
  const shoot = async (name) =>
    shots &&
    writeFile(
      join(shots, 'hand-' + name + '.png'),
      await host.evaluate(async ({ desktopCapturer }) => {
        const [screen] = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 1440, height: 900 }
        })
        return screen.thumbnail.crop({ x: 0, y: 0, width: 1280, height: 800 }).toPNG().toString('base64')
      }),
      'base64'
    )

  const say = page.getByLabel('아이보에게 질문', { exact: true })
  async function ask(...steps) {
    const answered = new Promise((done) => {
      for (const event of ['requestfinished', 'requestfailed'])
        page.on(event, (r) => r.url().endsWith('/instructions') && done())
    })
    await say.fill(JSON.stringify(steps))
    await page.keyboard.press('Enter')
    await answered
  }
  const bar = page.getByTestId('project-tab-bar')
  const tab = (name) => bar.getByRole('tab', { name, exact: true })
  const card = page.locator('.st-ask')
  const answer = (name) => card.getByRole('button', { name, exact: true }).click()
  const project = await page.evaluate(async () => {
    const [w] = await (await fetch('/api/workspaces')).json()
    const [p] = await (await fetch('/api/workspaces/' + w.id + '/projects')).json()
    return '/api/workspaces/' + w.id + '/projects/' + p.id
  })
  const get = (path) => page.evaluate(async (url) => (await fetch(url)).json(), project + path)
  const tabId = async (title) =>
    (await get('/tabs')).tabs.find((one) => one.title === title).id.slice(0, 6)
  const spoken = async () => {
    const { text } = (await get('/conversation')).at(-1)
    return text
      .split('\n')
      .filter((row) => row.startsWith('{'))
      .map((row) => JSON.parse(row))
  }
  /** The page of the browser that shows this address, wherever it is right now. */
  const guest = (url, act) =>
    host.evaluate(
      async ({ BrowserWindow, BaseWindow, webContents }, { url, act }) => {
        const wc = webContents
          .getAllWebContents()
          .find((w) => !w.isDestroyed() && w.getURL().startsWith(url))
        if (!wc) return
        const inside = (win) =>
          win?.contentView.children.some((view) => view.webContents === wc && view.getVisible())
        const [win] = BrowserWindow.getAllWindows()
        if (act === 'press') {
          for (const type of ['mouseDown', 'mouseUp'])
            wc.sendInputEvent({ type, x: 500, y: 500, button: 'left', clickCount: 1 })
          return
        }
        return {
          shown: inside(win),
          stage: BaseWindow.getAllWindows().length - BrowserWindow.getAllWindows().length,
          out: await wc.executeJavaScript('document.getElementById("out").textContent'),
          who: await wc.executeJavaScript('document.getElementById("who").value')
        }
      },
      { url, act }
    )

  await t.test('in the background, with a small picture beside Aibo', async () => {
    const url = at('127.0.0.1') + '/'
    const reading = ask(['look_at_page', { url }], ['wait', 2500])
    await expect(tab('연습장')).toBeVisible()
    await expect(tab('연습장')).toHaveAttribute('aria-selected', 'false')
    await expect(bar.locator('.d-tab[data-hand]')).toHaveCount(1)
    const small = page.locator('.st-sight')
    await expect(small.locator('canvas[data-seen]')).toBeVisible()
    const lit = await small.locator('canvas').evaluate((el) => {
      const copy = document.createElement('canvas')
      copy.width = el.width
      copy.height = el.height
      const pen = copy.getContext('2d')
      pen.drawImage(el, 0, 0)
      const { data } = pen.getImageData(0, 0, el.width, el.height)
      let white = 0
      for (let i = 0; i < data.length; i += 4) if (data[i] > 240 && data[i + 1] > 240) white++
      return white / (data.length / 4)
    })
    assert.ok(lit > 0.6, 'the page is drawn: ' + lit)
    assert.equal((await guest(url)).shown, false)
    await shoot('beside')
    // Its picture leads to the page itself.
    await small.click()
    await expect(tab('연습장')).toHaveAttribute('aria-selected', 'true')
    await expect.poll(async () => (await guest(url)).shown).toBe(true)
    assert.equal((await guest(url)).stage, 0)
    await expect(small).toHaveCount(0)
    await reading
    await expect(bar.locator('.d-tab[data-hand]')).toHaveCount(0)
    const [{ page: text }] = await spoken()
    assert.match(text, /^page \w{6} · "연습장"/)
  })

  const id = async () => (await spoken()).at(-1).page.match(/^page (\w{6})/)[1]
  await t.test('in front of the person, and in the same page', async () => {
    const url = at('127.0.0.1') + '/'
    // What the person did themself is still there.
    await host.evaluate(({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(url))
      return wc.executeJavaScript('document.getElementById("who").value = "사람"')
    }, url)
    await ask(['look_at_page', {}])
    const [seen] = await spoken()
    assert.match(seen.page, /textbox 이름 = "사람"/)
    const number = (words) => Number(new RegExp('\\[(\\d+) [^\\]]*' + words).exec(seen.page)[1])
    const steps = [
      { do: 'type', on: number('이름'), text: '아이보' },
      { do: 'click', on: number('하나 더'), times: 1 },
      { do: 'click', on: number('자세히') }
    ]
    const working = ask(['use_page', { page: await id(), steps }], ['wait', 900])
    await expect.poll(async () => (await guest(url)).out).toBe('n=1')
    await page.waitForTimeout(500)
    await shoot('front')
    await working
    assert.equal((await guest(url)).who, '아이보')
    // A link for a new tab becomes one, and the person stays where they are.
    await expect(bar.getByRole('tab')).toHaveCount(3)
    await expect(tab('연습장')).toHaveAttribute('aria-selected', 'true')
    const [done] = await spoken()
    assert.match(done.message, /3\. ok\. It opened a new tab: page \w{6} http/)
  })

  await t.test('the person takes it over with one click', async () => {
    const url = at('127.0.0.1') + '/'
    const [{ page: text }] = await spoken()
    const name = text.match(/^page (\w{6})/)[1]
    const waiting = ask([
      'use_page',
      { page: name, steps: [{ do: 'wait', seconds: 6 }, { do: 'reload' }] }
    ])
    await page.waitForTimeout(900)
    await guest(url, 'press')
    await expect(card).toContainText('직접 하시는 동안 기다릴게요')
    await shoot('taken')
    await answer('이어서 해 줘')
    await waiting
    const [done] = await spoken()
    assert.match(done.message, /1\. not done: the user did something/)
  })

  const shop = at('shop.example') + '/'
  await t.test('where they are signed in, only with their word', async () => {
    // The person has been there themself.
    await page.getByTitle('새 탭', { exact: true }).click()
    await page.keyboard.type(shop)
    await page.keyboard.press('Enter')
    await expect(tab('shop.example')).toHaveAttribute('aria-selected', 'true')
    await bar.getByRole('tab').first().click()
    const known = (await bar.getByRole('tab').count()) - 1
    const asked = ask(['look_at_page', { url: shop + 'cart' }], ['wait', 300])
    await expect(card).toContainText(new URL(shop).host + ', 제가 대신 써도 될까요?')
    await shoot('may')
    await answer('늘 괜찮아요')
    await asked
    // What it only read is not left lying around.
    await expect(bar.getByRole('tab')).toHaveCount(known + 1)
    await ask(['look_at_page', { page: await tabId('shop.example') }])
    const [seen] = await spoken()
    const name = seen.page.match(/^page (\w{6})/)[1]
    const number = Number(/\[(\d+) button 삭제/.exec(seen.page)[1])
    const removing = ask(['use_page', { page: name, steps: [{ do: 'click', on: number }] }])
    await expect(card).toContainText('‘삭제’ 누르기, 할까요?')
    assert.deepEqual(calls, [])
    await page.waitForTimeout(500)
    await shoot('before-delete')
    await answer('하기')
    await removing
    assert.deepEqual(calls, ['shop.example/delete'])
    const again = ask(['use_page', { page: name, steps: [{ do: 'click', on: number }] }])
    await expect(card).toContainText('‘삭제’ 누르기')
    await answer('하지 않기')
    await again
    assert.equal(calls.length, 1)
    assert.equal((await spoken())[0].status, 'refused')
  })

  await t.test('a place only Aibo has been to is nobody’s', async () => {
    const other = at('other.example') + '/'
    await ask(['look_at_page', { url: other }])
    await ask(['look_at_page', { url: other }])
    assert.equal((await spoken())[0].status, 'result')
  })

  await t.test('it goes on without a window in sight, and stops with the tab', async () => {
    const url = at('127.0.0.1') + '/away'
    await ask(['open', { thing: url }])
    await expect(tab('연습장').last()).toHaveAttribute('aria-selected', 'true')
    await ask(['look_at_page', {}])
    const [seen] = await spoken()
    const name = seen.page.match(/^page (\w{6})/)[1]
    const more = Number(/\[(\d+) button 하나 더/.exec(seen.page)[1])
    const window = (what) =>
      host.evaluate(({ BrowserWindow }, what) => BrowserWindow.getAllWindows()[0].emit(what), what)
    const working = ask(
      [
        'use_page',
        {
          page: name,
          steps: [
            { do: 'wait', seconds: 1 },
            { do: 'click', on: more }
          ]
        }
      ],
      ['wait', 700]
    )
    await page.waitForTimeout(300)
    await window('minimize')
    await expect.poll(async () => (await guest(url)).shown).toBe(false)
    await expect.poll(async () => (await guest(url)).out).toBe('n=1')
    await window('restore')
    await expect.poll(async () => (await guest(url)).shown).toBe(true)
    await working

    const closing = ask(
      ['quiet', ['look_at_page', { page: name }]],
      ['wait', 2600],
      ['use_page', { page: name, steps: [{ do: 'click', on: more }] }]
    )
    await page.waitForTimeout(2000)
    await page.locator('.d-tab:has([aria-selected=true]) .ts-close').click()
    await closing
    assert.match((await spoken())[0].message, /user closed this page|may have closed it/)
    await expect.poll(async () => await guest(url)).toBe(undefined)
  })
}
