import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import type { TaskWorkspace } from '../src/shared/tasks'

// Only a hidden, offscreen fixture process under Xvfb. No live account, native vault or external server.
const enabled =
  process.platform === 'linux' &&
  !!process.env.DISPLAY &&
  process.env.ORCA_BACKGROUND_LAUNCH === '1' &&
  process.env.AIBO_TASKS_SMOKE === '1'
const main = String.raw`
import {app,BrowserWindow,ipcMain,session} from 'electron'
import {join} from 'node:path'
import {Tasks} from './src/main/tasks'
import {fakePlane,memoryOnlyVault} from './tests/tasks-fixture'
const f=fakePlane()
const tasks=new Tasks(':memory:',{transport:f.transport,vault:memoryOnlyVault})
app.whenReady().then(async()=>{
  const initial=await tasks.invoke('tasks:get')
  const b=initial.boards[0]
  for(const [i,title] of ['포스터 색 조합 고르기','사진 두 장 골라두기','전시장과 일정 조율','첫 원고 확인'].entries()){
    await tasks.invoke('tasks:save',{draft:{
      title,notes:['살구색과 아이보리 중 하나로 정해요.','','',''][i],
      board:b.id,column:b.columns[[0,0,1,2][i]].id,priority:['medium','none','urgent','low'][i],
      assignee:['fox','cat','fox','cat'][i],checks:[],due:['2027-03-01',undefined,'2027-02-25','2027-02-21'][i]
    }})
  }
  session.defaultSession.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!d.url.startsWith('file:')}))
  const win=new BrowserWindow({show:false,skipTaskbar:true,width:982,height:745,webPreferences:{
    sandbox:true,contextIsolation:true,nodeIntegration:false,offscreen:true,backgroundThrottling:false,spellcheck:false,
    preload:join(__dirname,'preload.cjs')
  }})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  ipcMain.handle('mock',async(event,op,args)=>{
    if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('fixture only')
    if(op==='mock:counts')return {total:f.calls.length,writes:f.writes().length}
    if(op==='mock:conflict'){f.item.updated_at='2027-01-01T10:59:01Z';return}
    const value=await tasks.invoke(op,args)
    if(op==='tasks:createBrief')win.webContents.send('mock:records',{kind:'records',view:'tasks'})
    return value
  })
  await win.loadFile(join(__dirname,'index.html'))
})
app.on('before-quit',()=>tasks.close())
`

const preload = String.raw`
const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('aibo',{invoke:(op,data)=>ipcRenderer.invoke('mock',op,data),on:listener=>{
  const receive=(_,event)=>listener(event)
  ipcRenderer.on('mock:records',receive)
  return ()=>ipcRenderer.removeListener('mock:records',receive)
}})
`
const renderer = String.raw`
import React from 'react'
import {createRoot} from 'react-dom/client'
import '@fontsource-variable/manrope'
import '@fontsource-variable/noto-sans-kr'
import './src/renderer/src/base.css'
import './src/renderer/src/settings/settings.css'
import {Context} from './src/renderer/src/app'
import {TasksView,TasksSettings} from './src/renderer/src/tasks'
import {templates} from './src/shared/domain'
const root=createRoot(document.getElementById('root'))
const profiles=[{...templates[0],id:'fox'},{...templates[3],id:'cat'}]
const state={active:'fox',profiles,settings:{timezone:'Asia/Seoul'},schedule:[]}
let seq=0
window.route=(view='tasks',target={})=>{
  const ctx={state,who:profiles[0],now:Date.parse('2027-03-01T02:00:00Z'),route:{view,seq:++seq,...target},
    react:()=>{},notify:(text)=>window.notified=text,open:sheet=>window.sheet=sheet,
    insert:payload=>window.inserted=payload,go:window.route}
  root.render(<React.StrictMode><Context.Provider value={ctx}>
    {view==='settings'?<div className="prefs" style={{height:'100%',overflow:'auto'}}><div className="pref-section"><TasksSettings/></div></div>:<TasksView key={seq}/>}
  </Context.Provider></React.StrictMode>)
}
window.route()
`
const html = String.raw`<!doctype html><html lang="ko" data-motion="reduced"><head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'">
<link rel="stylesheet" href="page.css"></head><body><div id="root"></div><script src="page.js"></script></body></html>`

test(
  'hidden Electron task board, keyboard, drag, schedule, chat, team and explicit Plane reviews',
  { skip: !enabled, timeout: 70_000 },
  async () => {
    const { build } = await import('esbuild')
    const { _electron } = await import('playwright-core')
    const dir = await mkdtemp(join(tmpdir(), 'aibo-tasks-fixture-'))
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
        const workspace = () =>
          page.evaluate(() => window.aibo.invoke<TaskWorkspace>('tasks:get', {}))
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
          if (!process.env.AIBO_TASKS_SHOTS) return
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
            join(process.env.AIBO_TASKS_SHOTS, name + '.png'),
            Buffer.from(bitmap, 'base64')
          )
        }
        const fits = async () => {
          const overflow = await page.evaluate(() =>
            [
              ...document.querySelectorAll<HTMLElement>(
                '.tk-head,.tk-local,.tk-project,.tk-plane,.tk-dialog,.tk-settings,.modal-body,.tk-lane,.tk-destination,.tk-remote-list'
              )
            ]
              .filter((x) => x.scrollWidth > x.clientWidth + 1)
              .map((x) => [x.className, x.clientWidth, x.scrollWidth])
          )
          assert.deepEqual(overflow, [])
        }
        await button('새 할 일').waitFor()
        await fits()
        assert.deepEqual(await counts(), { total: 0, writes: 0 })
        await page.keyboard.press('n')
        await field('제목').fill('초대장 보내기')
        await field('메모').fill('시안 검토 뒤 연락하기')
        await field('담당 캐릭터').selectOption('cat')
        await field('우선순위').selectOption('high')
        await dialog.getByRole('button', { name: '내일', exact: true }).click()
        await button('항목 추가').click()
        await field('1번 항목').fill('문구 확인')
        await field('1번 항목 완료').check()
        await button('항목 추가').click()
        await field('2번 항목').fill('날짜 확인')
        await shot('editor')
        await button('추가하기').click()
        const entry = button('초대장 보내기 편집')
        await entry.waitFor()
        const local = (await workspace()).tasks.find((t) => t.title === '초대장 보내기')!
        assert.equal(local.due, '2027-03-02')
        await shot('board')
        await entry.focus()
        await page.keyboard.press('Alt+ArrowRight')
        await page
          .locator('.tk-lane')
          .nth(1)
          .getByRole('button', { name: '초대장 보내기 편집' })
          .waitFor()
        await entry.dragTo(page.locator('.tk-lane').nth(2).locator('.tk-new'))
        await button('초대장 보내기 다시 열기').click()
        await page
          .locator('.tk-lane')
          .first()
          .getByRole('button', { name: '초대장 보내기 편집' })
          .waitFor()
        await button('목록').click()
        await page.locator('.is-list').waitFor()
        await field('할 일 검색').fill('날짜 확인')
        assert.equal(await page.locator('.tk-card').count(), 1)
        await button('검색 및 필터 해제').click()
        await entry.click()
        await button('시간 잡기').click()
        const schedule = await page.evaluate(() => (window as any).sheet)
        assert.equal(schedule.type, 'event')
        assert.equal(schedule.draft.taskId, local.id)
        assert.equal(schedule.draft.owner, 'cat')
        assert.equal(schedule.draft.day, local.due)
        await entry.click()
        await button('협업 요청').click()
        const team = await page.evaluate(() => (window as any).sheet)
        assert.equal(team.type, 'job')
        assert.deepEqual(team.draft.members, ['fox', 'cat'])
        assert.match(team.draft.brief, /날짜 확인/)
        await entry.click()
        await button('대화에 넣기').click()
        const inserted = await page.evaluate(() => (window as any).inserted)
        assert.equal(inserted.send, undefined)
        assert.match(inserted.text, /시안 검토/)
        await page.evaluate((id) => (window as any).route('tasks', { tab: id }), local.id)
        await dialog.waitFor()
        assert.equal(await field('제목').inputValue(), local.title)
        await button('취소').click()
        await button('보드').click()
        await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
        await resize([365, 660])
        await fits()
        await shot('board-small')
        await entry.click()
        await fits()
        await shot('editor-small')
        await button('취소').click()
        await button('할 일과 Plane 설정').click()
        await field('API 주소').fill('https://project.invalid')
        await field('워크스페이스 슬러그').fill('example')
        await field('개인 API 키').fill('plane_synthetic_fixture_only')
        await field('새 항목 만들기').check()
        await field('상태, 제목, 우선순위, 마감일 수정').check()
        await button('연결 설정 저장').click()
        await button('Plane 보기').waitFor()
        await fits()
        await shot('settings-small')
        assert.equal(await field('개인 API 키').inputValue(), '')
        await button('Plane 보기').click()
        await button('프로젝트 목록 불러오기').waitFor()
        assert.deepEqual(await counts(), { total: 0, writes: 0 })
        await button('프로젝트 목록 불러오기').click()
        await button('선택한 프로젝트 읽기').click()
        await button('편집').waitFor()
        await fits()
        await shot('plane-small')
        await button('편집').click()
        await dialog.getByLabel('상태', { exact: true }).selectOption({ label: '작업 중' })
        await button('보낼 내용 검토').click()
        await button('확인하고 변경').waitFor()
        await fits()
        await shot('preview-small')
        assert.deepEqual(await counts(), { total: 3, writes: 0 })
        assert.ok(await button('확인하고 변경').isDisabled())
        await field('보낼 프로젝트와 내용을 확인했어요.').check()
        await button('확인하고 변경').click()
        await dialog.waitFor({ state: 'detached' })
        assert.equal((await counts()).writes, 1)
        await resize([982, 745])
        await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
        await button('Plane에 추가').click()
        await field('로컬 할 일에서 가져오기').selectOption(local.id)
        assert.equal(await field('제목').inputValue(), local.title)
        assert.equal(await field('마감일').inputValue(), local.due)
        assert.equal(await field('우선순위').inputValue(), local.priority)
        await field('제목').fill('전시장을 달빛으로 꾸미기')
        await button('보낼 내용 검토').click()
        await field('보낼 프로젝트와 내용을 확인했어요.').check()
        assert.doesNotMatch(await dialog.innerText(), /시안 검토|날짜 확인|소라/)
        await button('확인하고 만들기').click()
        await dialog.waitFor({ state: 'detached' })
        assert.equal((await counts()).writes, 2)
        await shot('plane')
        await button('편집').last().click()
        await field('제목').fill('다른 이름')
        await button('보낼 내용 검토').click()
        await button('확인하고 변경').waitFor()
        await page.evaluate(() => window.aibo.invoke('mock:conflict'))
        await field('보낼 프로젝트와 내용을 확인했어요.').check()
        await button('확인하고 변경').click()
        await dialog.getByRole('alert').waitFor()
        assert.equal((await counts()).writes, 2)
        await dialog.locator('footer button').click()
        await button('항목 새로고침').click()
        await page
          .locator('.tk-remote-list article')
          .filter({ hasText: '전시 소개 문구 쓰기' })
          .getByRole('button', { name: '이 기기에 복사' })
          .click()
        assert.equal(await field('제목').inputValue(), '전시 소개 문구 쓰기')
        await button('추가하기').click()
        await dialog.waitFor({ state: 'detached' })
        assert.ok((await workspace()).tasks.some((t) => t.title === '전시 소개 문구 쓰기'))
        await shot('copied')
        await button('전시 소개 문구 쓰기 편집').waitFor()
        await page.evaluate(() =>
          window.aibo.invoke('tasks:createBrief', {
            title: '패널에서 추가한 일',
            approved: true,
            assignee: 'fox'
          })
        )
        await button('패널에서 추가한 일 편집').waitFor()
        assert.equal((await counts()).writes, 2)
        assert.deepEqual(errors, [])
      } finally {
        await instance.close()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)
