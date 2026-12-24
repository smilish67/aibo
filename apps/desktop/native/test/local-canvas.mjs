// Linux: run node test/local-canvas.mjs in apps/desktop/native after the desktop Vite build.
// What Aibo does by itself, in the real app: its own locks, its own process, its own window.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { expect } from 'playwright/test'
import { alone, install, isolate, isolated, open, stage } from './local-app.mjs'

if (!isolated) await isolate('local-canvas')
else
  test(
    'local desktop · a page, a map of research and a view of its own on the canvas',
    { timeout: 90000 },
    canvas
  )

async function canvas(t) {
  alone()
  // What Aibo does is written in the words of the user.
  await install('agy', '../../core/test/stand-in-aibo.cjs')
  const { host, page } = await open(await stage())
  t.after(() => host.close().catch(() => {}))
  const ask = async (...steps) => {
    // The page stops reading at the last line, which counts as cancelled.
    const answered = new Promise((done) => {
      for (const event of ['requestfinished', 'requestfailed'])
        page.on(event, (r) => r.url().endsWith('/instructions') && done())
    })
    await page.getByLabel('아이보에게 질문', { exact: true }).fill(JSON.stringify(steps))
    await page.keyboard.press('Enter')
    await answered
  }
  const card = (text) => page.locator('article[data-card-id]').filter({ hasText: text })

  await ask([
    'write_document',
    { title: '요금 비교', text: '**가**가 싸요.\n\n| 곳 | 값 |\n| - | - |\n| 가 | 1 |' }
  ])
  await expect(card('요금 비교').locator('table')).toContainText('가')
  t.diagnostic('A page written by Aibo is on the canvas, formatted')

  // A link can have a name looked up, and the name may say anything. Only the browser sees that.
  const heard = join(tmpdir(), 'heard.json')
  await host.evaluate(
    ({ session }, path) =>
      session.defaultSession.netLog.startLogging(path, { captureMode: 'everything' }),
    heard
  )
  await ask([
    'make_view',
    {
      title: '세어 보기',
      html: `<link rel="dns-prefetch" href="//said-1.example.invalid"><script>
        const link = document.createElement('link')
        Object.assign(link, { rel: 'dns-prefetch', href: 'https://said-2.example.invalid' })
        document.head.append(link)
      </script><button id="more">하나 더</button><p id="n"></p><ul id="log"></ul><script>
        const show = async () => (document.getElementById('n').textContent = 'n=' + ((await aibo.load()) ?? 0))
        document.getElementById('more').onclick = async () => { await aibo.save(((await aibo.load()) ?? 0) + 1); show() }
        const log = (text) => { const li = document.createElement('li'); li.textContent = text; document.getElementById('log').append(li) }
        const outside = async (name, act) => { try { await act(); log(name + ' reached') } catch { log(name + ' closed') } }
        ;(async () => {
          await outside('core', () => fetch('http://127.0.0.1:4317/api/auth/me'))
          await outside('web', () => fetch('http://127.0.0.1:9/'))
          log('issues ' + (await aibo.data('issues')).length)
          show()
        })()
      </script>`
    }
  ])
  const view = card('세어 보기').frameLocator('iframe')
  await expect(view.locator('#n')).toHaveText('n=0')
  await expect(view.locator('#log li')).toHaveText(['core closed', 'web closed', 'issues 0'])
  await view.locator('#more').click()
  await expect(view.locator('#n')).toHaveText('n=1')
  // A view that leaves for another address stays where it is.
  await view
    .locator('#n')
    .evaluate(() => setTimeout(() => (location.href = 'http://127.0.0.1:4317/'), 0))
  await page.waitForTimeout(300)
  await expect(view.locator('#n')).toHaveText('n=1')
  await host.evaluate(({ session }) => session.defaultSession.netLog.stopLogging())
  const log = await readFile(heard, 'utf8')
  assert.match(log, /\/views\//)
  assert.doesNotMatch(log, /said-\d/)
  t.diagnostic('A view of its own draws, keeps what was entered and reaches nothing outside')

  const map = ask(
    [
      'research',
      {
        question: '어느 쪽이 나을까',
        directions: [
          { title: '가', look_for: '가격' },
          { title: '느린 나', look_for: '가격' }
        ]
      }
    ],
    ['gather', 0]
  )
  const page2 = card('어느 쪽이 나을까')
  await expect(page2).toContainText('느린 나')
  await map
  await expect(page2).toContainText('가를 추천해요.')
  t.diagnostic('Research grows as a map and folds into its page')

  const look = await page.evaluate(async () => {
    const res = await fetch('/api/companion/tools', { method: 'POST', body: '{}' })
    return res.status
  })
  assert.ok(look >= 400, 'the window itself is not Aibo')
}
