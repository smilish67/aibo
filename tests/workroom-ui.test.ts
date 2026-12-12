import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { Workroom } from '../src/main/workroom'
import type { RoomFile } from '../src/shared/workroom'

// Only the native file chooser and cross-window notifications are doubles.
// All listing, version checks, editing, previews and recovery use the real local store.
test(
  'isolated workroom UI handles drops, guarded edits, project copies and narrow panes offline',
  { timeout: 30_000 },
  async (t) => {
    const bundle = await build({
      stdin: {
        contents: [
          'import {createRoot} from "react-dom/client"',
          'import {Workspace} from "./src/renderer/src/workroom/Workspace"',
          'const root=createRoot(document.getElementById("root"))',
          'window.aibo={invoke:window.roomInvoke,drop:(owner,files)=>window.roomDrop(owner,files.map(f=>f.name))}',
          'window.chooseRoom=(id)=>root.render(<Workspace characterId={id} refresh={0} onAttach={window.roomAttach} notify={window.roomNotify}/>)',
          'window.chooseRoom("demo")'
        ].join('\n'),
        resolveDir: process.cwd(),
        loader: 'tsx'
      },
      bundle: true,
      write: false,
      jsx: 'automatic',
      target: 'es2022',
      outfile: 'virtual/workroom.js',
      define: { 'process.env.NODE_ENV': '"production"' }
    })
    const browser = await chromium
      .launch({ headless: true, chromiumSandbox: true, args: ['--disable-background-networking'] })
      .catch((error) => {
        if (!String(error).includes("Executable doesn't exist")) throw error
        t.skip('Optional Playwright Chromium shell is unavailable.')
      })
    if (!browser) return
    t.after(() => browser.close())
    const temp = await mkdtemp(join(tmpdir(), 'aibo-room-ui-'))
    t.after(() => rm(temp, { recursive: true, force: true }))
    const csv = join(temp, '가격.csv')
    await writeFile(csv, '항목,가격\n연필,500\n펜,2500')
    const room = new Workroom(join(temp, 'copies'))
    const attached: RoomFile[][] = []
    const exported: string[] = []
    const notices: string[] = []
    const errors: string[] = []
    const page = await browser.newPage({ viewport: { width: 355, height: 600 } })
    page.setDefaultTimeout(4000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => route.abort())
    await page.exposeFunction(
      'roomInvoke',
      (op: string, args: { group: string; files: RoomFile[]; confirmed: boolean }) => {
        if (op === 'files:exportGroup') {
          assert.equal(args.confirmed, true)
          exported.push(args.group)
          return { canceled: false, count: args.files.length, folder: '사본' }
        }
        return room.invoke(op, args)
      }
    )
    await page.exposeFunction('roomDrop', (owner: string, names: string[]) => {
      assert.deepEqual(names, ['가격.csv'])
      return room.importPaths(owner, [csv])
    })
    await page.exposeFunction('roomAttach', (files: RoomFile[]) => {
      attached.push(files)
    })
    await page.exposeFunction('roomNotify', (message: string) => {
      notices.push(message)
    })
    await page.setContent(
      '<!doctype html><html lang="ko"><style>body{margin:0;background:white;--surface:white;--text:#333;--ink:#282828;--accent:#a43019;--accent-soft:#ffedeb;--muted:#666;--line:#eee;--bg:#fafafa;--danger:#9f1000}#root{height:100vh}</style><div id="root"></div></html>'
    )
    for (const file of bundle.outputFiles) {
      if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text })
      if (file.path.endsWith('.js')) await page.addScriptTag({ content: file.text })
    }
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const body = page.getByRole('textbox', { name: '본문' })
    const dialog = page.getByRole('dialog')
    const visible = (value: string) => page.getByText(value, { exact: true }).first().waitFor()
    await button('컴퓨터에서 선택').waitFor()
    await button('새 메모').click()
    await dialog.getByLabel('파일 이름').fill('보고서')
    await body.fill('먼저 쓴 글')
    await button('취소').click()
    await button('계속 편집').click()
    assert.equal(await body.inputValue(), '먼저 쓴 글')
    await button('메모 저장').click()
    await visible('먼저 쓴 글')
    assert.equal(await page.locator('.wr-sidebar').isVisible(), false)
    await button('편집').click()
    await body.fill('둘째 글')
    await body.press('Control+s')
    await visible('둘째 글')
    await button('버전').click()
    await page.locator('.wr-history button').last().click()
    await visible('먼저 쓴 글')
    assert.equal(await button('대화에 첨부').count(), 0)
    await button('이 버전 복원').click()
    await button('복원').click()
    await button('편집').click()
    await body.fill('유지할 작성본')
    const [active] = await room.list('demo')
    assert.equal(active.revision, 3)
    await room.invoke('files:edit', { ...active, text: '다른 창의 내용' })
    await button('새 버전 저장').click()
    await dialog.getByRole('alert').waitFor()
    assert.equal(await body.inputValue(), '유지할 작성본')
    await button('새 사본으로 저장').click()
    await visible('유지할 작성본')
    await button('파일 목록으로').click()
    await page.setViewportSize({ width: 980, height: 620 })
    const checks = page.getByRole('checkbox')
    assert.equal(await checks.count(), 2)
    await checks.first().check()
    await checks.last().check()
    await page.locator('.wr-bulk').getByText('정리').click()
    await dialog.getByLabel('프로젝트').fill('기획')
    await button('적용').click()
    await dialog.waitFor({ state: 'detached' })
    await button('프로젝트 내보내기').click()
    await dialog.getByText(/파일 2개/).waitFor()
    await button('저장 위치 선택').click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(exported, ['기획'])
    await page.locator('[data-workroom-drop]').evaluate((node) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File(['fixture'], '가격.csv'))
      node.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })
      )
    })
    await visible('3000')
    await button('원문').click()
    await page.locator('.wr-text').waitFor()
    await button('대화에 첨부').click()
    await button('휴지통').click()
    await button('이동').click()
    await dialog.waitFor({ state: 'detached' })
    assert.equal(attached[0]?.[0].name, '가격.csv')
    await button('휴지통 열기').click()
    await button('복구').click()
    await visible('3000')
    await page.getByRole('searchbox').fill('보고서')
    await page.locator('.wr-text').waitFor()
    assert.equal(await checks.count(), 2)
    await page.setViewportSize({ width: 355, height: 550 })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true
    )
    await page.evaluate(() => {
      ;(window as unknown as { chooseRoom: (id: string) => void }).chooseRoom('other')
    })
    await button('컴퓨터에서 선택').waitFor()
    assert.equal(await page.getByText('보고서.md', { exact: true }).count(), 0)
    assert.equal((await room.list('demo')).length, 3)
    assert.ok(notices.length > 0)
    assert.deepEqual(errors, [])
  }
)
