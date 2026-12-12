import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { fixture, mockTicket, serve } from './sekai-fixture'

async function screen(t: TestContext) {
  const bundle = await build({
    stdin: {
      contents: [
        'import {createRoot} from "react-dom/client"',
        'import {Context} from "./src/renderer/src/app"',
        'import "./src/renderer/src/base.css"',
        'import "./src/renderer/src/settings/settings.css"',
        'import {SekaiSettings} from "./src/renderer/src/sekai"',
        'const who={id:"one",name:"보리",tools:["tasks","schedule"]}',
        'createRoot(document.getElementById("root")).render(<Context.Provider value={{who,go:window.go}}><main className="preferences"><div className="pref-scroll"><div className="pref-section"><h2>할 일과 Plane</h2><SekaiSettings/></div></div></main></Context.Provider>)'
      ].join('\n'),
      resolveDir: process.cwd(),
      loader: 'tsx'
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    target: 'es2022',
    outfile: 'virtual/sekai.js',
    define: { 'process.env.NODE_ENV': '"production"' }
  })
  const browser = await chromium
    .launch({ headless: true, chromiumSandbox: true, args: ['--disable-background-networking'] })
    .catch((error) => {
      if (!String(error).includes("Executable doesn't exist")) throw error
      t.skip('Optional Chromium shell is unavailable.')
    })
  if (!browser) return
  t.after(() => browser.close())
  const rows = [
    mockTicket('작은 공연 리허설', { state: 'doing' }),
    mockTicket('현수막 문구 확정', { start: '09:00', end: '09:20' }),
    mockTicket('연주자 명단 정리', { state: 'paused', start: '', end: '' }),
    mockTicket('무대 조명 확인', { state: 'done', day: '', start: '', end: '' }),
    mockTicket('표시하면 안 되는 티켓', { remote: 'plane' })
  ]
  const reads: string[] = []
  const port = await serve(t, (req, res) => {
    reads.push(req.url!)
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({ today: '2027-03-02', chat_turns: [], tasks: rows, jobs: ['private chat'] })
    )
  })
  const f = fixture(t, rows, { port })
  const { store } = f
  store.set('settings', { ...store.settings, timezone: 'America/Los_Angeles' })
  store.saveProfile({ ...store.profile(store.active), name: '보리' })
  const errors: string[] = [],
    actions: string[] = [],
    routes: string[] = []
  const page = await browser.newPage({ viewport: { width: 975, height: 790 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    errors.push(route.request().url())
    return route.abort()
  })
  await page.exposeFunction('go', (view: string) => routes.push(view))
  await page.exposeFunction('invoke', (op: string, data: object) => {
    actions.push(op)
    return f.sekai.invoke(op, data)
  })
  await page.setContent('<!doctype html><html lang="ko"><div id="root"></div></html>')
  await page.addScriptTag({
    content:
      'window.aibo={invoke:window.invoke};if(!crypto.randomUUID)crypto.randomUUID=()=>("' +
      randomUUID() +
      '")'
  })
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
    if (file.path.endsWith('.js')) await page.addScriptTag({ content: file.text })
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const box = (name: string) => page.getByRole('checkbox', { name, exact: true })
  const noOverflow = async () =>
    assert.deepEqual(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '.sk-settings,.pref-scroll,dialog[open],.modal-body,dialog[open] footer,.sk-task,.sk-dest,.sk-tools'
          )
        ]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className)
      ),
      []
    )
  await button('이 기기의 세카이').waitFor()
  return { ...f, page, errors, actions, reads, routes, button, box, noOverflow }
}

test(
  'offline UI explicitly previews loopback data, excludes private fields, checks selected overlaps and saves only reviewed choices',
  { timeout: 30000 },
  async (t) => {
    const ui = await screen(t)
    if (!ui) return
    const { page, button, box, errors, actions, reads, routes, noOverflow } = ui
    await button('이 기기의 세카이').click()
    await page.getByText('127.0.0.1:18769/api/snapshot').waitFor()
    assert.deepEqual(reads, [])
    assert.deepEqual(actions, [])
    await noOverflow()
    await button('목록만 읽기').click()
    await box('작은 공연 리허설 선택').waitFor()
    assert.deepEqual(reads, ['/api/snapshot'])
    assert.doesNotMatch(await page.locator('dialog').innerText(), /private|표시하면 안 되는/)
    assert.equal(await button('선택 검토').isDisabled(), true)
    await noOverflow()
    await box('작은 공연 리허설 선택').check()
    assert.equal(await box('작은 공연 리허설 일정 추가').isChecked(), false)
    await box('현수막 문구 확정 선택').check()
    await button('선택한 시간도 추가').click()
    await page.getByText(/선택한 시간이 겹쳐요/).waitFor()
    assert.equal(await button('선택 검토').isDisabled(), true)
    await page.setViewportSize({ width: 352, height: 598 })
    await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
    await noOverflow()
    await box('현수막 문구 확정 일정 추가').uncheck()
    await button('선택 검토').click()
    await button('확인한 사본 저장').waitFor()
    await noOverflow()
    assert.equal((await ui.list()).tasks.length, 0)
    assert.equal(await page.locator('dialog article').count(), 2)
    await button('선택 수정').click()
    assert.equal(await box('작은 공연 리허설 일정 추가').isChecked(), true)
    await button('선택 검토').click()
    await button('확인한 사본 저장').click()
    await page.getByText('새 할 일 2개 · 새 일정 1개').waitFor()
    assert.equal((await ui.list()).tasks.length, 2)
    assert.equal(ui.store.list('events').length, 1)
    assert.deepEqual(reads, ['/api/snapshot', '/api/snapshot'])
    await button('할 일 보기').click()
    assert.deepEqual(routes, ['tasks'])
    await button('개인 티켓 JSON 선택').click()
    await button('파일 다시 선택').waitFor()
    await page.getByLabel('티켓 제목 검색').fill('연주자')
    await button('보이는 항목 선택').click()
    await button('취소').click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.deepEqual(actions, ['sekai:preview', 'sekai:apply', 'sekai:preview', 'sekai:discard'])
    assert.equal(reads.length, 2)
    assert.equal((await ui.list()).tasks.length, 2)
    assert.deepEqual(errors, [])
  }
)
