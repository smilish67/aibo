import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { Activity } from '../src/main/activity'
import { Planetarium } from '../src/main/activity/planetarium'
import type { ActivityPage, ActivitySettingsInfo } from '../src/shared/activity'

test(
  'the local timeline, handoffs, settings and one-time external view work without opening a service',
  { timeout: 35000 },
  async (t) => {
    const now = Date.now()
    const hits: string[] = []
    const activity = new Activity(
      ':memory:',
      new Planetarium(async (_port, path) => {
        hits.push(path)
        if (path === '/api/overview')
          return {
            sessions: [
              {
                sid: 'Codex/fixture',
                agent: 'Codex',
                last: new Date(now).toISOString(),
                first: new Date(now - 49000).toISOString(),
                title: '노출 금지',
                n: 19,
                tools: 7
              }
            ]
          }
        return {
          events: [
            {
              kind: 'tool',
              key: 'fixture',
              at: new Date(now).toISOString(),
              label: 'web_search',
              detail: '노출 금지'
            }
          ],
          first: 1
        }
      })
    )
    t.after(() => activity.close())
    const ops = [
      'team:start',
      'calendar:save',
      'chat:reply',
      'knowledge:save',
      'tasks:move',
      'project:read',
      'surface:commit',
      'files:organize',
      'focus:start'
    ]
    for (let i = 0; i < 58; i++) {
      const op = ops[i % ops.length]
      activity.record({
        op,
        owner: i % 2 && i > 4 ? 'b' : 'a',
        at: now - i * 3290000,
        duration: i === 2 ? 7380 : 108,
        outcome: i === 6 ? 'error' : 'done',
        ...(op === 'team:start' && { jobId: 'j', chatId: 'c' }),
        ...(op === 'calendar:save' && { eventId: 'e' }),
        ...(op === 'chat:reply' && { chatId: i % 2 ? 'secret' : 'c' }),
        ...(op === 'knowledge:save' && { noteId: 'n' }),
        ...(op === 'tasks:move' && { taskId: 't' })
      })
    }
    const initial = (await activity.invoke('activity:list', {})) as ActivityPage
    const bundle = await build({
      bundle: true,
      write: false,
      outdir: 'virtual',
      format: 'iife',
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'skip-live-models',
          setup(b) {
            b.onResolve({ filter: /^\.\/(Live|Vrm)$/ }, (args) => ({
              path: args.path,
              namespace: 'unused'
            }))
            b.onLoad({ filter: /.*/, namespace: 'unused' }, () => ({
              contents: 'export const Live=()=>null,Vrm=Live'
            }))
          }
        }
      ],
      stdin: {
        loader: 'tsx',
        resolveDir: process.cwd(),
        contents: `
     import {useState} from 'react'
     import {createRoot} from 'react-dom/client'
     import './src/renderer/src/base.css'
     import './src/renderer/src/settings/settings.css'
     import {Context,SimpleModal} from './src/renderer/src/app'
     import {ActivityView,ActivitySettings} from './src/renderer/src/activity'
     import {templates} from './src/shared/domain'
     const profiles=templates.slice(0,2).map((p,i)=>({...p,id:i?'b':'a'}))
     const now=Date.now()
     const jobs=[{id:'j',owner:'a',chatId:'c',mode:'review',state:'review',created:now-61000,updated:now,
       brief:'분석 요청 본문',steps:profiles.map((p,i)=>({id:p.id,characterId:p.id,name:p.name,role:p.role,state:i?'review':'done',
       started:now-52000,ended:now-1000,body:'노출 금지'}))}]
     const state={profiles,settings:{timezone:'Asia/Seoul'},jobs,
       chats:[{id:'c',owner:'a',title:'주간 계획 점검',running:false},{id:'secret',owner:'b',title:'노출 금지',running:true}],schedule:[{id:'e',owner:'a',title:'회의',day:'2026-12-27'}]}
     const calls=window.calls=[]
     function Fixture(){
       const [route,change]=useState({view:'activity',seq:1})
       const [sheet,open]=useState(null)
       window.show=(view,tab)=>change(p=>({view,tab,seq:p.seq+1}))
       const ctx={state,who:profiles[0],route,open:s=>{if(s.type==='confirm')open(s);else calls.push(['open',s])},
         close:()=>open(null),notify:v=>calls.push(['notify',v]),run:f=>f(),insert:v=>calls.push(['insert',v]),
         go:(view,target)=>calls.push(['go',view,target]),activate:(id,chat)=>calls.push(['activate',id,chat])}
       return <Context.Provider value={ctx}>
         {route.view==='settings'?<div className="pref-scroll" style={{height:'100%'}}><div className="pref-section"><ActivitySettings/></div></div>:<ActivityView/>}
         {sheet&&<SimpleModal sheet={sheet}/>}
       </Context.Provider>
     }
     createRoot(document.querySelector('#root')).render(<Fixture/>)
   `
      }
    })
    const browser = await chromium
      .launch({ headless: true, args: ['--disable-background-networking'] })
      .catch((e) => {
        if (!String(e).includes("Executable doesn't exist")) throw e
        t.skip('Install the optional Playwright Chromium shell to run the renderer check.')
        return null
      })
    if (!browser) return
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1030, height: 780 } })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(4000)
    await page.route('**/*', (r) => r.abort())
    await page.exposeFunction('fixture', (op: string, data: unknown) => activity.invoke(op, data))
    await page.setContent('<!doctype html><meta charset=utf-8><div id="root"></div>')
    await page.addScriptTag({
      content:
        "crypto.randomUUID??=()=> '215357fe-44b0-442f-9ac6-db78b3acbd31';window.aibo={invoke:(op,data)=>window.fixture(op,data)}"
    })
    await page.addStyleTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith('.css'))!.text
    })
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const record = (title: string) => page.locator('.av-record').filter({ hasText: title }).first()
    const last = () => page.evaluate('window.calls.at(-1)')
    const fit = async (width: number) => {
      await page.setViewportSize({ width, height: 700 })
      const overflow = await page
        .locator(
          '.av-root,.av-feed,.av-side,.av-detail,.av-connect,.av-settings,.av-controls,.av-record,.av-sessions'
        )
        .evaluateAll((nodes) =>
          nodes
            .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
            .map((el) => [el.className, el.scrollWidth, el.clientWidth])
            .slice(0, 4)
        )
      assert.deepEqual(
        overflow,
        [],
        'horizontal overflow at ' + width + ': ' + JSON.stringify(overflow)
      )
    }
    await record('협업 요청').waitFor()
    await page.getByText('확인을 기다리는 결과가 있어요.').waitFor()
    assert.equal(await page.locator('.av-record').count(), 40)
    await button('이전 기록 더 보기').click()
    await page.locator('.av-record').nth(57).waitFor()
    await record('협업 요청').press('Enter')
    await page.getByRole('heading', { name: '협업 진행 상황' }).waitFor()
    assert.equal(await page.locator('.av-steps li').count(), 2)
    assert(!((await page.locator('.av-detail').textContent()) ?? '').includes('노출 금지'))
    await button('작업실 열기').click()
    assert.deepEqual(await last(), ['go', 'team', { jobId: 'j' }])
    await page.getByRole('button', { name: /대화 열기/ }).click()
    assert.deepEqual(await last(), ['activate', 'a', 'c'])
    await button('할 일로').click()
    const task = (await last()) as [string, string, { task: string }]
    assert.deepEqual(task.slice(0, 2), ['go', 'tasks'])
    assert.match(task[2].task, /^\d\d\/\d\d \d\d:\d\d 협업 요청 결과 확인하기$/)
    await button('대화 초안').click()
    const draft = (await last()) as [string, { text: string }]
    assert.equal(draft[0], 'insert')
    assert.deepEqual(Object.keys(draft[1]), ['text'])
    assert.match(draft[1].text, /협업 요청/)
    assert.doesNotMatch(draft[1].text, /노출 금지|주간 계획|분석 요청/)
    await button('일정 잡기').click()
    assert.equal(((await last()) as any)[1].type, 'event')
    await button('협업 맡기기').click()
    assert.equal(((await last()) as any)[1].type, 'job')
    for (const width of [1030, 766, 540, 385, 318]) await fit(width)
    await button('목록으로').click()
    await button('필터').click()
    for (const width of [318, 491, 780, 1070]) await fit(width)
    await page.getByRole('combobox', { name: '처리 결과' }).selectOption('error')
    await record('승인한 동작 실행').waitFor()
    assert.equal(await page.locator('.av-record').count(), 1)
    await record('승인한 동작 실행').click()
    await button('기록 숨기기').click()
    await page.getByText('조건에 맞는 기록이 없어요.').waitFor()
    await page.getByLabel('숨긴 기록만').check()
    await record('승인한 동작 실행').click()
    await button('숨김 해제').click()
    await button('전체 기록 보기').click()
    await record('일정 저장').click()
    await page.getByRole('button', { name: /일정 열기/ }).click()
    assert.deepEqual(await last(), ['go', 'calendar', { day: '2026-12-27' }])
    await record('지식 저장').click()
    await button('지식 열기').click()
    assert.deepEqual(await last(), ['go', 'knowledge', { tab: 'n' }])
    await record('할 일 이동').click()
    await button('할 일 열기').click()
    assert.deepEqual(await last(), ['go', 'tasks', { tab: 't' }])
    await button('기록 삭제').click()
    await button('취소').click()
    assert.equal(((await activity.invoke('activity:settings')) as ActivitySettingsInfo).count, 58)
    await button('기록 삭제').click()
    await page.getByRole('dialog').getByRole('button', { name: '기록 삭제' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(((await activity.invoke('activity:settings')) as ActivitySettingsInfo).count, 57)
    await page.getByLabel('활동 검색').fill('답변')
    await record('답변 작성').click()
    await page
      .locator('.av-detail')
      .getByText(/7\.4초/)
      .first()
      .waitFor()
    await page.locator('.av-record').filter({ hasText: '답변 작성' }).nth(1).click()
    await page.getByText(/열 수 없는 출처/).waitFor()
    assert.equal(await page.getByRole('button', { name: /대화 열기/ }).count(), 0)
    assert.doesNotMatch((await page.locator('.av-root').textContent()) ?? '', /노출 금지/)
    await page.evaluate((id) => {
      ;(window as any).show('activity', id)
    }, initial.entries[0].id)
    await page.getByRole('heading', { name: '협업 진행 상황' }).waitFor()
    await button('Planetarium').click()
    await button('기록 불러오기').waitFor()
    assert.equal(hits.length, 0)
    assert(await button('기록 불러오기').isDisabled())
    await page.getByLabel(/이번에만/).check()
    await button('기록 불러오기').click()
    await page.getByRole('button', { name: /Codex/ }).click()
    await page.getByText('검색과 탐색').waitFor()
    assert(!((await page.locator('.av-root').textContent()) ?? '').includes('노출 금지'))
    assert.equal(hits.length, 2)
    await fit(318)
    await button('연결 닫기').click()
    await button('기록 불러오기').waitFor()
    await fit(318)
    await page.evaluate('window.show("settings")')
    await button('연결 화면 열기').click()
    assert.deepEqual(await last(), ['go', 'activity', { tab: 'planetarium' }])
    assert.equal(hits.length, 2)
    const toggle = page.getByRole('switch', { name: '새 활동 기록하기' })
    await toggle.click()
    await page.locator('button[aria-label="새 활동 기록하기"][aria-checked=false]').waitFor()
    await page.getByLabel('활동 기록 보관 기간').selectOption('7')
    await page.getByRole('dialog').getByRole('button', { name: '기간 줄이기' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(
      ((await activity.invoke('activity:settings')) as ActivitySettingsInfo).prefs.days,
      7
    )
    await fit(318)
    await button('모두 삭제').click()
    await page.getByRole('dialog').getByRole('button', { name: '모두 삭제' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal(((await activity.invoke('activity:settings')) as ActivitySettingsInfo).count, 0)
    assert.deepEqual(errors, [])
  }
)
