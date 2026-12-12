import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

// Opt-in only. A throwaway hidden Electron shell renders the real Browser
// and Project components and the real AX reader. Network and OS providers are fakes.
const enabled =
  process.platform === 'linux' &&
  process.env.ORCA_BACKGROUND_LAUNCH === '1' &&
  process.env.AIBO_SURFACE_SMOKE === '1' &&
  !!process.env.DISPLAY

const preload = String.raw`
const { contextBridge, ipcRenderer } = require("electron")
contextBridge.exposeInMainWorld("aibo", {
  invoke: (op, args) => ipcRenderer.invoke("mock", op, args)
})
`

const main = String.raw`
import { app, BrowserWindow, ipcMain } from "electron"
import { join } from "node:path"
import { Surfaces } from "./src/main/surfaces"
import { Project } from "./src/main/project"
const project = new Project(async () => join(__dirname, "sample"))
import { Desktop } from "./src/main/surfaces/windows/desktop"
let note = "메모장 시험"
const target = { app:"notepad", title:"시험.txt - 메모장", process:1234, born:"100000", handle:"88" }
const desktop = new Desktop(async (call) => {
  if (call.op === "list") return { windows:[
    target,
    {...target,title:"같은 제목",handle:"89"},
    {...target,title:"*같은 제목",handle:"90"}
  ] }
  if (call.op === "apply") note = call.value
  return {
    title:target.title, text:note, stamp:"test-stamp", uncertain:false,
    items:[{id:"document",runtime:"4.1.3",text:"편집",writable:true}]
  }
}, true)
const requests = []
const fixture = [
  "<title>아이보 연구 노트</title>",
  "<p>한글 문서입니다.</p><p>둘째 <a href='#note'>문단</a>입니다.</p>",
  "<script>document.body.textContent = 12345; window.open('https://other.example.org/')</script>",
  "<img src=https://other.example.org/x><iframe src=https://other.example.org/missing></iframe>",
  "<p hidden>hidden-fixture</p><p>password fixture</p>",
  "<form method=post><input type=password name=code value=not-real></form>",
  "<form action=/find><input type=search name=q placeholder=자료검색><button>찾기</button></form>",
  "<a href='/more?lang=ko&amp;page=42'>다음 페이지</a>",
  "<a href='/login'>사용자 로그인</a>",
  "<a href='javascript:void(0)'>무시</a>",
  "<a href='/guide/" + "한글".repeat(65) + "'>긴 주소 확인</a>"
].join("")
const surfaces = new Surfaces({ desktop, get:async (address) => {
  requests.push(address)
  return { kind:"html", body:fixture }
}})
app.whenReady().then(() => {
  const main = new BrowserWindow({
    width:1000, height:760, show:false, skipTaskbar:true,
    webPreferences:{ sandbox:true, contextIsolation:true, nodeIntegration:false,
      preload:join(__dirname, "preload.cjs"), offscreen:true, spellcheck:false, backgroundThrottling:false }
  })
  main.webContents.setWindowOpenHandler(() => ({ action:"deny" }))
  ipcMain.handle("mock", (event, op, args) => {
    if (event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame) throw Error("test owner")
    if (op.startsWith("project:")) return project.invoke(op,args,event.sender)
    return op === "fixture" ? {requests,note} : surfaces.invoke(op,args,event.sender)
  })
  main.loadFile(join(__dirname,"index.html"))
})
app.on("before-quit", () => { surfaces.close(); project.close() })
`

const renderer = String.raw`
import React from "react"
import { createRoot } from "react-dom/client"
import "./src/renderer/src/base.css"
import { Browser } from "./src/renderer/src/surfaces/Browser"
import { Project } from "./src/renderer/src/project/Project"
const root = createRoot(document.getElementById("app"))
window.drafts = []
const onAsk = async (title,text) => { window.drafts.push({title,text}) }
window.openSample = () => root.render(
  <React.StrictMode>
    <Project characterId="sample" assistantName="루루" onAsk={onAsk}
      notify={() => {}} onSave={async (title,text) => { window.sample = {title,text} }}/>
  </React.StrictMode>
)
root.render(
  <React.StrictMode>
    <Browser characterId="sample" initialUrl="https://docs.example.org/intro" task="연구 자료 확인"
      assistantName="모리" onAsk={onAsk}
      notify={() => {}} onSave={async (title,text) => { window.saved = {title,text} }}/>
  </React.StrictMode>
)
`

const pageHtml = String.raw`
<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'">
<style>
html,body,#app{height:100%;margin:0;font-family:sans-serif;background:#faf9f7;color:#27221f}
:root{--surface:#fff;--panel:#f6f4f0;--bg:#faf9f7;--ink:#27221f;--text:#36312a;--line:#e8e4de;
--accent:#ed6234;--accent-soft:#ffebdd;--danger:#b32424;--muted:#6e6861;--shadow:0 6px 30px #26211a20}
button{background:#fff;border:1px solid #eee;color:#302822;border-radius:10px;padding:6px 12px}
.primary{background:var(--accent);border:none;color:white}
</style><link rel="stylesheet" href="./page.css"></head><body><div id="app"></div><script src="page.js"></script></body></html>
`

test(
  'isolated Electron, synthetic document and window, real IPC/React/AX chain',
  {
    skip: !enabled,
    timeout: 60_000
  },
  async () => {
    const { build } = await import('esbuild')
    const { _electron } = await import('playwright-core')
    const dir = await mkdtemp(join(tmpdir(), 'aibo-surface-'))
    const environment = {
      HOME: dir,
      XDG_CONFIG_HOME: join(dir, 'config'),
      XDG_CACHE_HOME: join(dir, 'cache'),
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      DISPLAY: process.env.DISPLAY!,
      XAUTHORITY: process.env.XAUTHORITY ?? '',
      ORCA_BACKGROUND_LAUNCH: '1',
      LANG: 'C.UTF-8'
    }
    try {
      const example = join(dir, 'sample', 'src', 'timer.ts')
      await mkdir(join(dir, 'sample', 'src'), { recursive: true })
      await writeFile(example, '// 시간\nconst duration = 30\nconst label = "집중"\n')
      await writeFile(join(dir, 'sample', 'README.md'), 'Sample project')
      await writeFile(join(dir, 'sample', '.env'), 'not a real secret')
      await Promise.all([
        build({
          bundle: true,
          platform: 'node',
          target: 'node22',
          minify: true,
          format: 'cjs',
          external: ['electron'],
          stdin: { contents: main, resolveDir: process.cwd() },
          outfile: join(dir, 'main.cjs')
        }),
        build({
          bundle: true,
          platform: 'browser',
          format: 'iife',
          jsx: 'automatic',
          stdin: { contents: renderer, loader: 'tsx', resolveDir: process.cwd() },
          outfile: join(dir, 'page.js')
        }),
        writeFile(join(dir, 'preload.cjs'), preload),
        writeFile(join(dir, 'index.html'), pageHtml)
      ])
      const instance = await _electron.launch({
        executablePath: createRequire(import.meta.url)('electron') as string,
        args: [
          '--disable-gpu',
          '--disable-background-networking',
          '--user-data-dir=' + join(dir, 'profile'),
          join(dir, 'main.cjs')
        ],
        env: environment,
        chromiumSandbox: true,
        timeout: 15_000
      })
      try {
        const page = await instance.firstWindow()
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        page.setDefaultTimeout(8_000)
        const button = (name: string) => page.getByRole('button', { name, exact: true })
        const state = () =>
          page.evaluate(() => window.aibo.invoke<{ requests: string[]; note: string }>('fixture'))
        const drafts = () =>
          page.evaluate(
            () => (window as unknown as { drafts: { title: string; text: string }[] }).drafts
          )
        const ask = button('모리에게 물어보기')
        const confirm = () => button('허용하고 읽기').click()
        const layout = () =>
          page.evaluate(() =>
            Array.from(
              document.querySelectorAll<HTMLElement>(
                '.sf-reader,.sf-scroll,.sf-content,.sf-confirm,.sf-confirm-body,.sf-actions,.sf-snapshot-actions'
              )
            ).every((el) => el.scrollWidth <= el.clientWidth + 1)
          )
        const shot = async (name: string) => {
          if (!process.env.AIBO_SURFACE_SHOTS) return
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
              )
          )
          const bitmap = await instance.evaluate(async ({ BrowserWindow }) => {
            const win = BrowserWindow.getAllWindows()[0]
            const image = await win.webContents.capturePage(undefined, {
              stayHidden: true,
              stayAwake: true
            })
            return image.toPNG().toString('base64')
          })
          await writeFile(
            join(process.env.AIBO_SURFACE_SHOTS, name + '.png'),
            Buffer.from(bitmap, 'base64')
          )
        }
        await button('주소 확인').waitFor()
        await shot('welcome')
        await button('주소 확인').click()
        await page.locator('dialog').waitFor()
        assert.deepEqual((await state()).requests, [])
        assert.equal(await ask.count(), 0)
        await button('취소').click()
        await button('주소 확인').click()
        await confirm()
        await page.getByText('아이보 연구 노트', { exact: true }).waitFor()
        assert.deepEqual((await state()).requests, ['https://docs.example.org/intro'])
        assert.equal(
          await page.locator('.sf-reading pre').textContent(),
          '한글 문서입니다.\n둘째 문단입니다.'
        )
        assert.equal(await page.locator('.sf-link').count(), 2)
        assert.equal(await page.locator('.sf-entry').count(), 1)
        assert.ok(await layout())
        await shot('snapshot')
        await page.locator('.sf-reading pre').evaluate((el) => {
          const range = document.createRange()
          range.setStart(el.firstChild!, 0)
          range.setEnd(el.firstChild!, 2)
          const selection = document.getSelection()!
          selection.removeAllRanges()
          selection.addRange(range)
        })
        await button('선택 부분 저장').click()
        const saved = await page.evaluate(
          () => (window as unknown as { saved: { text: string } }).saved.text
        )
        assert.match(saved, /docs\.example\.org\/intro/)
        assert.match(saved, /> 한글$/)
        assert.deepEqual(await drafts(), [])
        await ask.click()
        assert.deepEqual(await drafts(), [{ title: '아이보 연구 노트', text: saved }])
        assert.match(saved, /확인 시각  \d{4}-/)
        assert.doesNotMatch(saved, /둘째/)
        await page.locator('.sf-reading pre').evaluate((el) => {
          const range = document.createRange()
          range.setStart(el.firstChild!, 2)
          range.setEnd(el.firstChild!, 3)
          const selection = document.getSelection()!
          selection.removeAllRanges()
          selection.addRange(range)
        })
        await page.getByText('인용할 글자를 본문 안에서만 선택해 주세요.').waitFor()
        assert.equal(await ask.isDisabled(), true)
        await page.evaluate(() => document.getSelection()?.removeAllRanges())
        await ask.click()
        const webDrafts = await drafts()
        assert.equal(webDrafts.length, 2)
        assert.match(webDrafts[1].text, /> 한글 문서입니다\.\n> 둘째 문단입니다\.$/)
        assert.equal((await state()).requests.length, 1)
        await page.getByLabel('자료검색').fill('문서 검색')
        await button('검색 주소 확인').click()
        assert.ok(
          (await page.locator('.sf-target strong').innerText()).endsWith(
            'q=%EB%AC%B8%EC%84%9C+%EA%B2%80%EC%83%89'
          )
        )
        await confirm()
        await page.getByLabel('웹 주소').filter({ visible: true }).waitFor()
        await page.waitForFunction(() =>
          document.querySelector<HTMLInputElement>('.sf-address input')?.value.includes('/find?q=')
        )
        await instance.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].setSize(365, 660)
        )
        await page.getByText('긴 주소 확인', { exact: true }).click()
        await page.locator('dialog').waitFor()
        assert.ok(await layout())
        await shot('approval')
        await button('취소').click()
        await button('이전에 읽은 문서').click()
        await page.waitForFunction(() =>
          document.querySelector<HTMLInputElement>('.sf-address input')?.value.endsWith('/intro')
        )
        await button('내 컴퓨터').click()
        await button('지원 창 찾기').click()
        await page.getByText(/제목이 같은 창이 여러 개예요/).waitFor()
        assert.equal(await page.getByRole('button', { name: /같은 제목/ }).count(), 0)
        await page.getByText('시험.txt - 메모장', { exact: true }).click()
        await confirm()
        await ask.waitFor()
        await shot('pc-reader')
        await ask.click()
        assert.equal((await drafts()).length, 3)
        assert.match(
          (await drafts())[2].text,
          /Windows 창 · 시험.txt - 메모장\n출처  메모장\n확인 시각[\s\S]*> 메모장 시험$/
        )
        assert.equal((await state()).note, '메모장 시험')
        await page.locator('textarea').fill('새 메모')
        await button('바뀔 내용 확인').click()
        await page.locator('dialog').waitFor()
        assert.equal((await state()).note, '메모장 시험')
        assert.ok(await layout())
        await shot('change')
        await button('한 번 실행').click()
        await page.getByText('변경 후 본문이 입력한 내용과 일치합니다.').waitFor()
        assert.equal((await state()).note, '새 메모')
        assert.equal((await state()).requests.length, 2)
        await button('작업 닫기').click()
        assert.equal(await page.locator('textarea').count(), 0)
        assert.deepEqual(
          await instance.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().map((w) => w.isVisible())
          ),
          [false]
        )
        await instance.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].setSize(960, 660)
        )
        await page.evaluate(() => (window as unknown as { openSample: () => void }).openSample())
        await button('프로젝트 폴더 열기').click()
        await page.getByText('timer.ts', { exact: true }).waitFor()
        await page.getByLabel('프로젝트 검색').fill('duration')
        await page.locator('.pr-hit').click()
        await button('2번째 줄 선택').click()
        await button('선택 내용 확인').click()
        await page.locator('.pr-review').waitFor()
        assert.equal(await page.evaluate(() => 'sample' in window), false)
        const selected = await page.locator('.pr-review pre').innerText()
        await shot('project-review')
        assert.ok(selected.includes('duration = 30'))
        assert.ok(!selected.includes('집중'))
        await button('보관함에 저장').click()
        await page.waitForFunction(() => 'sample' in window)
        assert.equal(
          await page.evaluate(
            () => (window as unknown as { sample: { text: string } }).sample.text
          ),
          selected
        )
        await button('선택 내용 확인').click()
        await button('루루에게 물어보기').click()
        await page.locator('.pr-review').waitFor({ state: 'detached' })
        const projectDrafts = await drafts()
        assert.equal(projectDrafts.length, 4)
        assert.equal(projectDrafts[3].text, selected)
        assert.match(projectDrafts[3].text, /src\/timer.ts\n선택한 줄 2행/)
        await writeFile(example, '// 시간\r\nconst duration = 30\r\nconst label = "집중"\r\n')
        await button('새로고침').click()
        await button('변경 1').click()
        await page.getByText('줄바꿈만 다름', { exact: true }).waitFor()
        await page.getByText('timer.ts', { exact: true }).click()
        await page.getByText('줄바꿈만 다름 · LF → CRLF', { exact: true }).waitFor()
        assert.equal(await page.locator('.pr-line.pr-add,.pr-line.pr-remove').count(), 0)
        await writeFile(example, '// 시간\nconst duration = 60\nconst label = "집중"\n')
        await button('새로고침').click()
        await button('변경 1').click()
        await page.getByText('timer.ts', { exact: true }).click()
        await page.getByText('+const duration = 60', { exact: true }).waitFor()
        await button('2번째 줄 선택').click()
        await button('3번째 줄 선택').click({ modifiers: ['Shift'] })
        await page.getByText('2줄 선택').waitFor()
        await shot('project')
        await instance.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].setSize(365, 640)
        )
        await button('파일 목록').waitFor()
        await shot('project-small')
        assert.ok(
          await page.evaluate(() =>
            Array.from(
              document.querySelectorAll<HTMLElement>(
                '.pr-root,.pr-top,.pr-split,.pr-file-head,.pr-selection'
              )
            ).every((el) => el.scrollWidth <= el.clientWidth + 1)
          )
        )
        await button('선택 내용 확인').click()
        await page.locator('.pr-review').waitFor()
        await writeFile(example, 'changed while reviewing')
        await shot('project-review-small')
        await button('루루에게 물어보기').click()
        await page.locator('.pr-review [role=alert]').waitFor()
        assert.equal((await drafts()).length, 4)
        assert.ok(
          await page.locator('.pr-review').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
        )
        await button('보관함에 저장').click()
        await page.locator('.pr-review [role=alert]').waitFor()
        assert.equal(
          await page.evaluate(
            () => (window as unknown as { sample: { text: string } }).sample.text
          ),
          selected
        )
        await button('취소').click()
        await button('프로젝트 닫기').click()
        await button('프로젝트 폴더 열기').waitFor()
        assert.deepEqual(errors, [])
      } finally {
        await instance.close()
      }
    } finally {
      await rm(dir, { recursive: true })
    }
  }
)
