import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'

export async function serveViews(app: FastifyInstance, props: Record<string, string>) {
  const output = await build({
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      cssCodeSplit: false,
      rollupOptions: {
        input: fileURLToPath(new URL('./client.tsx', import.meta.url)),
        output: { inlineDynamicImports: true }
      }
    }
  })
  if (!('output' in output)) throw Error('Missing Vite output')
  for (const file of output.output) {
    if (file.type === 'chunk')
      app.get('/client.js', async (_, reply) => reply.type('text/javascript').send(file.code))
    else if (file.fileName.endsWith('.css'))
      app.get('/work.css', async (_, reply) => reply.type('text/css').send(file.source))
  }
  app.get('/', async (_, reply) =>
    reply
      .type('text/html')
      .send(
        `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/work.css"><style>body{margin:0}main{height:calc(100dvh - 30px)}</style><body data-props='${JSON.stringify(props)}'><div id="app"></div><script type="module" src="/client.js"></script>`
      )
  )
}
export async function exercise(url: string) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.WORK_CHROMIUM })
  try {
    for (const width of [1200, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 790 } })
      page.setDefaultTimeout(6000)
      const errors: string[] = []
      const capture = async (name: string) => {
        if (process.env.WORK_SHOTS)
          await page.screenshot({ path: process.env.WORK_SHOTS + '/' + name + '-' + width + '.png' })
      }
      page.on('pageerror', (e) => errors.push(e.message))
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const fits = async () => {
        assert.equal(
          await page.evaluate(() =>
            Array.from(
              document.querySelectorAll<HTMLElement>(
                '.aibo-work,.aw-message,.aw-bar,.aw-issue,.aw-composer,.aw-detail'
              )
            ).every((el) => el.scrollWidth <= el.clientWidth + 1)
          ),
          true
        )
      }
      await page.goto(url)
      const content = '회의준비' + width
      const input = page.getByRole('textbox', { name: '메시지' })
      await input.waitFor()
      let attempt = 0
      const ids: string[] = []
      let resume!: () => void
      const gate = new Promise<void>((resolve) => {
        resume = resolve
      })
      await page.route('**/messages', async (route) => {
        const req = route.request()
        if (req.method() !== 'POST') return route.continue()
        ids.push(req.postDataJSON().client_msg_id)
        attempt++
        if (attempt === 1) return route.abort()
        if (attempt === 2) {
          const response = await route.fetch()
          await gate
          return route.fulfill({ response })
        }
        return route.continue()
      })
      await input.fill(content)
      await input.press('Enter')
      assert.equal(await page.locator('body').getAttribute('data-optimistic'), '1')
      await button('다시 보내기').click()
      const posted = page.locator('.aw-message[data-delivery=sent]').filter({ hasText: content })
      await posted.waitFor()
      assert.equal(ids[0], ids[1])
      assert.equal(await posted.count(), 1)
      const ack = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/messages')
      )
      resume()
      await ack
      await posted.getByRole('button', { name: '답글', exact: true }).click()
      const reply = page.getByRole('textbox', { name: '스레드 답장' })
      await reply.fill('검토안' + width)
      await reply.press('Enter')
      const child = page
        .locator('.aw-thread .aw-message[data-delivery=sent]')
        .filter({ hasText: '검토안' + width })
      await child.waitFor()
      await fits()
      await capture('thread')
      await button('스레드 닫기').click()
      assert.equal(await posted.count(), 1)
      await posted.getByRole('button', { name: '메시지 작업' }).click()
      await button('메시지 고정').click()
      await posted.locator('[aria-label="고정됨"]').waitFor()
      await button('고정 메시지').click()
      await posted.waitFor()
      await button('고정 메시지').click()
      await input.fill('@아이')
      await page.getByRole('option', { name: '@아이보' }).click()
      assert.equal(await input.inputValue(), '@아이보 ')
      await input.fill('')
      if (width > 390) {
        await posted.click({ button: 'right' })
        await button('보드에 참조 추가').click()
        assert.equal(await page.locator('body').getAttribute('data-board'), '1')
      }
      await posted.click({ button: 'right' })
      assert.equal(await button('보드에 참조 추가').count(), width === 390 ? 0 : 1)
      await button('이슈로 만들기').click()
      await page.getByRole('heading', { name: content, exact: true }).waitFor()
      await page.locator('.aw-detail .aw-status button').click()
      await page.locator('.aw-detail .aw-status button[aria-label*="진행 중"]').waitFor()
      await fits()
      await capture('issue')
      await page.getByLabel('댓글', { exact: true }).fill('확인')
      await button('댓글 등록').click()
      await page.getByText('확인', { exact: true }).waitFor()
      await button('상세 닫기').click()
      await page.getByLabel('상태 필터').selectOption('unstarted')
      await page.locator('.aw-open').filter({ hasText: content }).waitFor()
      await button('초기화').click()
      await button('칸반 보기').click()
      await page.locator('.aw-kanban').waitFor()
      await capture('kanban')
      await page.keyboard.press('c')
      await page.getByLabel('제목', { exact: true }).fill('정리' + width)
      await button('이슈 생성').click()
      await page.getByRole('heading', { name: '정리' + width }).waitFor()
      await button('search').click()
      await page.getByRole('textbox', { name: '통합 검색' }).fill('검토안' + width)
      await page.locator('.aw-hit').first().click()
      await child.waitFor()
      await fits()
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
