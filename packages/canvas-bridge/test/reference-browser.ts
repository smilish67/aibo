import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Page } from 'playwright'
import { build } from 'vite'
import type { ReferenceLocation } from '../src/document-types.ts'

// Only the production bundle loads BlockSuite and its Zod 3 compatibility layer.
export interface NativeText {
  length: number
  insert(text: string, index: number, attributes?: Record<string, unknown>): void
  yText: { applyDelta(delta: unknown[]): void }
}
export interface NativeBlock {
  id: string
  text?: NativeText
  children: NativeBlock[]
  props: unknown
  store: NativeStore
}
export interface NativeStore {
  root: NativeBlock
  addBlock(flavour: string, props: Record<string, unknown>, parent: string | NativeBlock): string
  getBlock(id: string): { model: NativeBlock }
  deleteBlock(block: NativeBlock): void
}

export async function editor(t: TestContext) {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const result = await build({
    root,
    configFile: false,
    logLevel: 'error',
    build: { write: false, target: 'es2022', rollupOptions: { input: join(root, 'editor.html') } }
  })
  if (Array.isArray(result) || !('output' in result)) throw Error('Expected one browser build')
  const origin = 'http://127.0.0.1'
  const assets = new Map(result.output.map((item) => [origin + '/' + item.fileName, item]))
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--disable-gpu']
  })
  const errors: string[] = []
  const page = await browser.newPage({
    viewport: { width: 1366, height: 768 },
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul'
  })
  t.after(async () => {
    try {
      errors.push(...(await page.evaluate(() => window.editorFixture?.errors.map(String) ?? [])))
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  })
  page.setDefaultTimeout(6000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 160))
  })
  await page.route('**/*', (route) => {
    const item = assets.get(route.request().url())
    if (!item) {
      errors.push('Unexpected request')
      return route.abort()
    }
    if (item.type === 'chunk') return route.fulfill({ contentType: 'text/javascript', body: item.code })
    return route.fulfill({
      contentType: item.fileName.endsWith('.css') ? 'text/css' : 'text/html',
      body: typeof item.source === 'string' ? item.source : Buffer.from(item.source)
    })
  })
  await page.goto(origin + '/editor.html')
  await page.waitForFunction(() => !!window.editorFixture?.handle)
  return page
}

export const locations = (p: Page) => p.evaluate(() => window.editorFixture.handle.referenceLocations!())
export const focus = (p: Page, location: ReferenceLocation) =>
  p.evaluate((location) => window.editorFixture.handle.focusReference!(location), location)
export const snapshot = (p: Page) =>
  p.evaluate(() => Array.from(window.editorFixture.handle.snapshot().data))

export async function highlighted(p: Page, selector: string, name: string) {
  const target = p.locator('main ' + selector)
  await target.waitFor()
  assert.ok(
    await target.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      const main = document.querySelector('main')!.getBoundingClientRect()
      return (
        rect.bottom > main.top &&
        rect.top < main.bottom &&
        rect.right > main.left &&
        rect.left < main.right &&
        el.getAnimations().some((a) => a.id === 'aibo-reference') &&
        getComputedStyle(el).outlineStyle === 'solid'
      )
    }),
    name
  )
  if (process.env.AIBO_EDITOR_QA)
    await p.screenshot({ path: join(process.env.AIBO_EDITOR_QA, 'reference-' + name + '.png') })
}

export async function slash(p: Page, command: string) {
  await p.locator('affine-paragraph').last().click()
  await p.waitForTimeout(180)
  await p.keyboard.type('/' + command, { delay: 65 })
  await p.locator('affine-slash-menu').waitFor({ state: 'attached' })
  await p.waitForTimeout(170)
  await p.keyboard.press('Enter')
  await p.locator('affine-' + command).waitFor()
}
