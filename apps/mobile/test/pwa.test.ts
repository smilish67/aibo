import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { chromium } from 'playwright'

test(
  'production install, shell-only cache, offline launch and session retry',
  { timeout: 60000 },
  async (t) => {
    const root = fileURLToPath(new URL('../', import.meta.url))
    const outDir = await mkdtemp(join(tmpdir(), 'aibo-mobile-dist-'))
    t.after(() => rm(outDir, { recursive: true, force: true }))
    const config = { root, logLevel: 'error' as const, build: { outDir, emptyOutDir: true } }
    await build(config)
    const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, proxy: {} } })
    t.after(() => server.close())
    const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(8000)
    const base = server.resolvedUrls!.local[0]
    assert.ok(base.endsWith('/mobile/'))
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({ status: 401, json: { code: 'no_session' } })
    )
    await page.goto(base)
    await page.getByLabel('이메일').waitFor()
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    const cached = await page.evaluate(async () => {
      const keys = await caches.keys()
      return (await (await caches.open(keys[0])).keys()).map((r) => new URL(r.url).pathname)
    })
    assert.ok(cached.includes('/mobile/'))
    assert.ok(cached.every((k) => k.startsWith('/mobile/')))
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await page.unrouteAll()
    await page.context().setOffline(true)
    await page.reload()
    await page.getByRole('button', { name: '서버에 다시 연결' }).waitFor({ timeout: 8000 })
    await page.context().setOffline(false)
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({ status: 401, json: { code: 'no_session' } })
    )
    await page.getByRole('button', { name: '서버에 다시 연결' }).click()
    await page.getByLabel('이메일').waitFor()
  }
)
