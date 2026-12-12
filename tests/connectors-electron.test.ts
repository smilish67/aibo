import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import type { ConnectorHit } from '../src/shared/connectors'

// Only a hidden, offscreen fixture process under Xvfb. No live account, native vault or external server.
const enabled =
  process.platform === 'linux' &&
  !!process.env.DISPLAY &&
  process.env.ORCA_BACKGROUND_LAUNCH === '1' &&
  process.env.AIBO_CONNECTORS_SMOKE === '1'
const main = String.raw`
import {app,BrowserWindow,ipcMain,session} from 'electron'
import {join} from 'node:path'
import {Connectors} from './src/main/connectors'
import {fixture,unavailableVault} from './tests/connectors-fixture'
const connectors=new Connectors(':memory:',{vault:unavailableVault})
app.whenReady().then(async()=>{
  const f=await fixture()
  app.on('before-quit',()=>{void f.stop()})
  session.defaultSession.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!d.url.startsWith('file:')}))
  const win=new BrowserWindow({show:false,skipTaskbar:true,width:982,height:745,webPreferences:{
    sandbox:true,contextIsolation:true,nodeIntegration:false,offscreen:true,backgroundThrottling:false,spellcheck:false,
    preload:join(__dirname,'preload.cjs')
  }})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  ipcMain.handle('mock',async(event,op,args)=>{
    if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('fixture only')
    if(op==='mock:counts')return {total:f.calls.length,writes:f.calls.filter(c=>c.method==='tools/call').length}
    if(op==='mock:endpoint')return f.endpoint
    return connectors.invoke(op,args,'fox')
  })
  await win.loadFile(join(__dirname,'index.html'))
})
app.on('before-quit',()=>connectors.close())
`

const preload = String.raw`
const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('aibo',{invoke:(op,data)=>ipcRenderer.invoke('mock',op,data)})
`
const renderer = String.raw`
import React from 'react'
import {createRoot} from 'react-dom/client'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-kr'
import './src/renderer/src/base.css'

import {Context} from './src/renderer/src/app'
import {ConnectorsView} from './src/renderer/src/connectors'
import {templates} from './src/shared/domain'
const root=createRoot(document.getElementById('root'))
const profiles=[{...templates[0],id:'fox'},{...templates[3],id:'cat'}]
const state={active:'fox',profiles,chats:[],settings:{timezone:'Asia/Seoul'},schedule:[]}
let seq=0
window.route=(view='connectors',target={},modelActions=false)=>{
  const ctx={state,who:{...profiles[0],support:{modelActions}},now:Date.parse('2027-03-01T02:00:00Z'),route:{view,seq:++seq,...target},
    react:()=>{},notify:(text)=>window.notified=text,open:sheet=>window.sheet=sheet,
    insert:payload=>window.inserted=payload,go:(view,target)=>window.navigation={view,target}}
  root.render(<React.StrictMode><Context.Provider value={ctx}>
    <ConnectorsView/>
  </Context.Provider></React.StrictMode>)
}
window.route()
`
const html = String.raw`<!doctype html><html lang="ko" data-motion="reduced"><head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'">
<link rel="stylesheet" href="page.css"></head><body><div id="root"></div><script src="page.js"></script></body></html>`

test(
  'isolated MCP server and hidden Electron UI require explicit grants, approval and result selection',
  { skip: !enabled, timeout: 70_000 },
  async () => {
    const { build } = await import('esbuild')
    const { _electron } = await import('playwright-core')
    const dir = await mkdtemp(join(tmpdir(), 'aibo-connectors-fixture-'))
    const env = {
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
      await Promise.all([
        build({
          entryPoints: ['src/main/connectors/schema-worker.ts'],
          bundle: true,
          format: 'cjs',
          target: 'node22',
          platform: 'node',
          outfile: join(dir, 'connector-schema.cjs')
        }),
        build({
          bundle: true,
          platform: 'node',
          target: 'node22',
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
          external: ['./Live', './Vrm'],
          loader: { '.woff2': 'file' },
          stdin: { contents: renderer, loader: 'tsx', resolveDir: process.cwd() },
          outfile: join(dir, 'page.js')
        }),
        writeFile(join(dir, 'preload.cjs'), preload),
        writeFile(join(dir, 'index.html'), html)
      ])
      const instance = await _electron.launch({
        executablePath: createRequire(import.meta.url)('electron') as string,
        chromiumSandbox: true,
        timeout: 15_000,
        env,
        args: [
          '--disable-gpu',
          '--disable-background-networking',
          '--user-data-dir=' + join(dir, 'profile'),
          join(dir, 'main.cjs')
        ]
      })
      try {
        const page = await instance.firstWindow()
        page.setDefaultTimeout(7000)
        const errors: string[] = []
        page.on('pageerror', (error) => errors.push(error.message))
        const button = (name: string) => page.getByRole('button', { name, exact: true })
        const field = (name: string) => page.getByLabel(name, { exact: true })
        const dialog = page.getByRole('dialog')
        const catalog = () =>
          page.evaluate(() => window.aibo.invoke<ConnectorHit[]>('connectors:catalog', {}))
        const counts = () =>
          page.evaluate(() => window.aibo.invoke<{ total: number; writes: number }>('mock:counts'))
        const resize = async (size: [number, number]) => {
          await instance.evaluate(
            ({ BrowserWindow }, [width, height]) =>
              BrowserWindow.getAllWindows()[0].setSize(width, height),
            size
          )
          await page.waitForFunction((width) => innerWidth === width, size[0])
        }
        const shot = async (name: string) => {
          if (!process.env.AIBO_CONNECTORS_SHOTS) return
          await page.evaluate(async () => {
            await document.fonts.ready
            await new Promise<void>((r) =>
              requestAnimationFrame(() => requestAnimationFrame(() => r()))
            )
          })
          const bitmap = await instance.evaluate(async ({ BrowserWindow }) => {
            const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage(
              undefined,
              { stayHidden: true, stayAwake: true }
            )
            return image.toPNG().toString('base64')
          })
          await writeFile(
            join(process.env.AIBO_CONNECTORS_SHOTS, name + '.png'),
            Buffer.from(bitmap, 'base64')
          )
        }
        const fits = async () => {
          const overflow = await page.evaluate(() =>
            [
              ...document.querySelectorAll<HTMLElement>(
                '.cx-root,.cx-head,.cx-switch,.cx-workbench,.cx-detail,.cx-tools,.cx-dialog,.modal-body,.cx-preview,.cx-input,.cx-result'
              )
            ]
              .filter((x) => x.scrollWidth > x.clientWidth + 1)
              .map((x) => [x.className, x.clientWidth, x.scrollWidth])
          )
          assert.deepEqual(overflow, [])
        }

        const endpoint = await page.evaluate(() => window.aibo.invoke<string>('mock:endpoint'))
        await button('첫 서버 등록하기').waitFor()
        await fits()
        await shot('start')
        await button('서버 추가').click()
        await field('서버 이름').fill('산책 도우미')
        await field('Streamable HTTP 주소').fill(endpoint)
        await field('인증').selectOption('session')
        await field('Bearer 토큰').fill('only_fake_Aibo_94727624')
        await button('이 기기에 저장').click()
        await button('목록 읽기').waitFor()
        assert.deepEqual(await counts(), { total: 0, writes: 0 })
        await button('목록 읽기').click()
        await button('취소').click()
        assert.equal((await counts()).total, 0)
        await button('서버에서 도구 확인').click()
        await button('확인하고 읽기').click()
        await page.getByText('산책 날씨', { exact: true }).first().click()
        await button('이 도구 허용').waitFor()
        assert.deepEqual(await catalog(), [])
        await button('이 도구 허용').click()
        await button('보낼 내용 검토').waitFor()
        const [allowed] = await catalog()
        assert.equal(allowed.title, 'weather.lookup')
        await field('city').fill('입력한 도시')
        await button('아이보와 입력 준비').click()
        await button('대화 초안에 넣기').waitFor()
        const prompt = dialog.locator('.cx-preview')
        assert.match(await prompt.innerText(), /weather.lookup/)
        assert.match(await prompt.innerText(), /"required":\["city"\]/)
        assert.doesNotMatch(
          await prompt.innerText(),
          /days|127\.0\.0\.1|도시 이름|입력한 도시|only_fake|도시를 입력하면|\[aibo\]/
        )
        assert.ok(!(await prompt.innerText()).includes(allowed.id))
        await dialog.locator('label').filter({ hasText: 'days' }).locator('input').check()
        assert.match(await prompt.innerText(), /"days":\{"type":"integer"\}/)
        const verified = await prompt.textContent()
        await fits()
        await shot('prepare')
        await button('대화 초안에 넣기').click()
        assert.deepEqual(await page.evaluate(() => (window as any).inserted), { text: verified })
        const task = JSON.stringify({ city: '인천', days: 5 })
        await page.evaluate(
          ([id, task]) =>
            (window as any).route('connectors', { tab: id, task, toolName: 'wrong.tool' }, true),
          [allowed.id, task]
        )
        await page.getByText('목록에서 도구를 골라 주세요.').waitFor()
        await page.getByText('산책 날씨', { exact: true }).first().click()
        await field('city').waitFor()
        assert.equal(await button('제안한 입력 불러오기').count(), 0)
        assert.equal(await field('city').inputValue(), '')
        await page.evaluate(
          ([id, task]) =>
            (window as any).route(
              'connectors',
              { tab: id, task, toolName: 'weather.lookup' },
              true
            ),
          [allowed.id, task]
        )
        await button('제안한 입력 불러오기').waitFor()
        assert.equal(await field('city').inputValue(), '')
        await button('아이보와 입력 준비').click()
        assert.match(
          await prompt.innerText(),
          /\[aibo\]\{"tool":"tools","text":"weather.lookup \{\}"\}/
        )
        assert.doesNotMatch(await prompt.innerText(), /인천|127\.0\.0\.1|only_fake/)
        await button('취소').click()
        await button('제안한 입력 불러오기').click()
        assert.equal(await prompt.innerText(), task)
        assert.ok((await dialog.innerText()).includes(endpoint))
        await button('취소').click()
        assert.equal(await field('city').inputValue(), '')
        await button('제안한 입력 불러오기').click()
        await button('입력란에 적용').click()
        assert.equal(await field('인수 JSON').inputValue(), task)
        assert.equal(await button('제안한 입력 불러오기').count(), 0)
        assert.deepEqual(await counts(), { total: 3, writes: 0 })
        await page.evaluate(
          (id) =>
            (window as any).route('connectors', {
              tab: id,
              task: '산책하기 좋은 날을 골라 주세요.'
            }),
          allowed.id
        )
        await field('city').waitFor()
        assert.equal(await field('city').inputValue(), '')
        assert.deepEqual(await counts(), { total: 3, writes: 0 })
        await button('보낼 내용 검토').click()
        await page.getByRole('alert').waitFor()
        assert.equal((await counts()).total, 3)
        await field('city').fill('서울')
        await field('days').fill('2')
        await field('format').selectOption('short')
        await fits()
        await shot('form')
        await button('JSON').click()
        assert.deepEqual(JSON.parse(await field('인수 JSON').inputValue()), {
          city: '서울',
          days: 2,
          format: 'short'
        })
        await button('보낼 내용 검토').click()
        await button('이번 한 번 실행').waitFor()
        assert.ok(await button('이번 한 번 실행').isDisabled())
        assert.match(await dialog.innerText(), /서울/)
        assert.doesNotMatch(await dialog.innerText(), /only_fake|좋은 날/)
        assert.deepEqual(await counts(), { total: 3, writes: 0 })
        await fits()
        await shot('approval')
        await button('취소').click()
        await button('보낼 내용 검토').click()
        await field('서버 주소와 도구, 보낼 값을 확인했어요.').check()
        await button('이번 한 번 실행').click()
        const text = field('받은 텍스트')
        await text.waitFor()
        assert.match(await text.inputValue(), /맑아요/)
        assert.doesNotMatch(await text.inputValue(), /never display|does-not-exist/)
        assert.equal(await page.locator('.cx-result img, .cx-result a').count(), 0)
        assert.ok(await button('선택한 내용 검토').isDisabled())
        assert.deepEqual(await counts(), { total: 6, writes: 1 })
        await shot('result')
        await text.evaluate((el) => {
          const node = el as HTMLTextAreaElement
          node.focus()
          node.setSelectionRange(0, node.value.indexOf('\n'))
          node.dispatchEvent(new Event('select', { bubbles: true }))
        })
        await button('선택한 내용 검토').click()
        await button('대화에 넣기').click()
        const inserted = await page.evaluate(() => (window as any).inserted)
        assert.equal(inserted.send, undefined)
        assert.match(inserted.text, /아침은 맑아요/)
        assert.doesNotMatch(inserted.text, /돌아오세요|temperature/)
        await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
        await resize([365, 660])
        await button('전체 선택').click()
        await button('선택한 내용 검토').click()
        await fits()
        await shot('review-small')
        await button('서재 초안').click()
        const navigation = await page.evaluate(() => (window as any).navigation)
        assert.equal(navigation.view, 'knowledge')
        assert.match(navigation.target.task, /temperature/)
        await button('허용 해제').click()
        await button('이 도구 허용').waitFor()
        await fits()
        await shot('list-small')
        assert.equal((await catalog()).length, 0)
        assert.equal((await counts()).writes, 1)
        await button('연결 종료').click()
        await button('확인하고 종료').click()
        await page.getByText('저장한 목록', { exact: true }).waitFor()
        await button('서버 설정').click()
        assert.equal(await field('Bearer 토큰').inputValue(), '')
        await fits()
        await shot('settings-small')
        await button('삭제').click()
        await button('연결 삭제').click()
        await button('첫 서버 등록하기').waitFor()
        assert.deepEqual(errors, [])
      } finally {
        await instance.close()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)
