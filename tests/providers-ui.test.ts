import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

test(
  'provider panel supports approval, keyboard editing, model discovery, and compact sizes offline',
  { timeout: 30_000 },
  async (t) => {
    const bundle = await build({
      write: false,
      bundle: true,
      format: 'iife',
      jsx: 'automatic',
      outdir: 'virtual',
      define: { 'process.env.NODE_ENV': '"production"' },
      stdin: {
        loader: 'tsx',
        resolveDir: process.cwd(),
        contents: `
      import { createRoot } from 'react-dom/client'
      import { Providers } from './src/renderer/src/providers/Providers'
      let cancelInstall,attempt=0
      window.aibo = {
        async invoke(op,draft){
          if(op==='provider:list')return window.locked?[{id:'locked',kind:'openai',name:'예제 서버',model:'fake',hasKey:true,needsKey:true}]:[]
          if(op==='provider:device-status')return {supported:true,progress:cancelInstall?{phase:'model',received:10,total:100}:undefined}
          if(op==='provider:install'){
            if(!draft.approved||draft.model!=='Qwen3-1.7B-Q4_K_M')throw Error('approval missing')
            if(!attempt++)return new Promise((_,reject)=>{cancelInstall=()=>{cancelInstall=null;reject(Error('설치 취소됨'))}})
            if(!draft.cache||draft.path)throw Error('cache selection missing')
            return {id:'fixture-1',kind:'ondevice',name:'예제 모델',model:draft.model,hasKey:false}
          }
          if(op==='provider:cancel-install'){cancelInstall();return true}
          if(op==='provider:choose-cli')return {ticket:'fixture',executable:'/example/agy'}
          if(op==='provider:storage')return {available:false}
          if(op==='provider:models')return ['alpha','beta']
          if(op==='provider:save'){
            if(draft.kind==='acp'&&(!draft.approved||!draft.ticket))throw new Error('approval missing')
            return {id:draft.id??draft.kind,kind:draft.kind,name:draft.name,model:draft.model,endpoint:draft.endpoint,cli:draft.cli,hasKey:!!draft.apiKey}
          }
          if(op==='provider:test')return '모의 연결 확인'
          if(op==='provider:remove')return true
          throw new Error('unexpected operation')
        }
      }
      const root=createRoot(document.querySelector('#app'))
      window.used=[]
      window.render=(name='모리',current='local',key='one')=>root.render(
        <Providers key={key} onChange={()=>window.refresh} notify={()=>{}} assistantName={name} currentId={current}
         onUse={name?(id=>window.used.push(id)):undefined}/>)
      window.render()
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
    try {
      const page = await browser.newPage({ viewport: { width: 920, height: 725 } })
      page.setDefaultTimeout(3500)
      await page.route('**/*', (route) => route.abort())
      const pageErrors: string[] = []
      page.on('pageerror', (e) => pageErrors.push(e.message))
      await page.setContent(`<!DOCTYPE html><meta charset="utf-8"><style>
      body{margin:0;font-family:sans-serif;--surface:white;--text:#45413a;--muted:#777;--ink:#25221d;--accent:#c95330;--accent-soft:#fff1e9;--line:#ede6e1;--panel:#f7f4f1;--border:#e5dcd6;--danger:#ae332a}
      #app{height:100vh;overflow:hidden}.primary,.subtle,.icon-button{border:none;border-radius:9px}
    </style><div id="app"></div>`)
      await page.addStyleTag({
        content: bundle.outputFiles.find((f) => f.path.endsWith('.css'))!.text
      })
      await page.addScriptTag({
        content: bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text
      })
      const panel = page.locator('.aibo-providers')
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const noOverflow = async () =>
        assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      await page.getByRole('heading', { name: '모델 연결' }).waitFor()
      await noOverflow()
      await page.setViewportSize({ width: 308, height: 500 })
      await page.getByText('약 1.13GB 다운로드').waitFor()
      const local = page.getByRole('group', { name: '기본 도우미' })
      await local.getByText('사용 중').waitFor()
      await local.getByRole('button', { name: '모리와 대화' }).click()
      assert.deepEqual(await page.evaluate('window.used'), ['local'])
      await noOverflow()
      await button('다운로드 및 설치').click()
      await page.getByText(/모델 다운로드 · 10%/).waitFor()
      await button('설치 취소').click()
      await page.getByText('설치 취소됨').waitFor()
      await page.getByText('받아 둔 설치 파일 사용').click()
      await page.getByText('Qwen3-1.7B-Q4_K_M.gguf').waitFor()
      await noOverflow()
      await page.evaluate('void(window.refresh=new Promise(finish=>window.finishRefresh=finish))')
      await button('폴더 선택 및 설치').click()
      await page.getByText('예제 모델', { exact: true }).waitFor()
      const installed = page.getByRole('article', { name: '예제 모델' })
      assert.ok(await installed.getByRole('button', { name: '모리와 대화' }).isDisabled())
      await page.evaluate('window.finishRefresh()')
      await page.waitForFunction(
        () => (document.activeElement as HTMLElement)?.dataset.useProvider === 'fixture-1'
      )
      assert.equal(await page.evaluate('document.activeElement.dataset.useProvider'), 'fixture-1')
      await installed.getByRole('button', { name: '모리와 대화' }).click()
      assert.deepEqual(await page.evaluate('window.used'), ['local', 'fixture-1'])
      await page.evaluate('window.render("하늘","fixture-1")')
      await installed.getByText('사용 중').waitFor()
      await installed.getByRole('button', { name: '하늘과 대화' }).waitFor()
      await noOverflow()
      await button('예제 모델 삭제').click()
      await page.getByText(/내려받은 모델·실행 파일/).waitFor()
      assert.ok(await installed.getByRole('button', { name: '하늘과 대화' }).isDisabled())
      await button('연결 삭제').click()
      await page.evaluate('window.render()')
      await page.getByRole('button', { name: /CLI · ACP/ }).click()
      await noOverflow()
      await button('자동 찾기').click()
      await page.getByText('/example/agy').waitFor()
      assert(await button('연결 추가').isDisabled())
      await page.getByRole('checkbox').check()
      await button('연결 추가').click()
      await page.getByText('Antigravity', { exact: true }).waitFor()
      await page
        .getByRole('article', { name: 'Antigravity' })
        .getByRole('button', { name: '모리와 대화' })
        .press('Enter')
      assert.deepEqual(await page.evaluate('window.used'), ['local', 'fixture-1', 'acp'])
      await button('연결 확인').click()
      await page.getByText('모의 연결 확인').waitFor()
      await button('Antigravity 삭제').click()
      await button('연결 삭제').click()
      await page.getByRole('button', { name: /OpenAI 호환/ }).click()
      await page.locator('input[type=password]').fill('fixture-secret')
      assert(await button('모델 조회').isDisabled())
      assert(await page.getByRole('checkbox', { name: '이번 실행 동안만 키 보관' }).isChecked())
      await noOverflow()
      await button('취소').click()
      await page.getByRole('button', { name: /Ollama/ }).click()
      await button('모델 조회').click()
      await page.getByRole('combobox').selectOption('beta')
      await page.getByRole('textbox', { name: /연결 이름/ }).fill('개인 모델')
      await button('연결 추가').click()
      await button('개인 모델 수정').click()
      assert.equal(await page.locator('#ap-model-id').inputValue(), 'beta')
      assert.equal(await page.locator('#ap-model-id').isEditable(), false)
      await page.getByRole('textbox', { name: /연결 이름/ }).fill('수정한 이름')
      await button('변경 저장').click()
      await page.getByText('수정한 이름').waitFor()
      await page.evaluate('window.render("한".repeat(32),"ollama")')
      await page.getByRole('article', { name: '수정한 이름' }).getByText('사용 중').waitFor()
      const longLabel = page.getByRole('button', { name: '한'.repeat(32) + '과 대화' }).first()
      for (const width of [308, 461, 505, 657, 920]) {
        await page.setViewportSize({ width, height: 680 })
        await noOverflow()
        const suffix = longLabel.getByText('과 대화', { exact: true })
        assert(
          await suffix.evaluate(
            (el) =>
              el.getBoundingClientRect().right <=
              el.closest('button')!.getBoundingClientRect().right
          )
        )
      }
      await page.evaluate('window.render("Mori","ollama")')
      await button('Mori · 대화하기').first().waitFor()
      await page.evaluate('window.locked=true;window.render("모리","local","two")')
      const locked = page.getByRole('article', { name: '예제 서버' })
      await locked.getByText(/키 입력 필요/).waitFor()
      assert.ok(await locked.getByRole('button', { name: '모리와 대화' }).isDisabled())
      await page.evaluate('window.render("","local","two")')
      await button('모리와 대화').first().waitFor({ state: 'detached' })
      assert.equal(await page.locator('[data-use-provider]').count(), 0)
      await noOverflow()
      assert.deepEqual(pageErrors, [])
    } finally {
      await browser.close()
    }
  }
)

test(
  'the current character changes models only after confirmation and starts a fresh conversation',
  { timeout: 15000 },
  async (t) => {
    const bundle = await build({
      write: false,
      bundle: true,
      format: 'iife',
      jsx: 'automatic',
      outdir: 'virtual',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'model-settings-only',
          setup(build) {
            build.onResolve(
              { filter: /^\.\.\/(Desktop|calendar\/Editor|hearing\/Hearing)$/ },
              (args) => ({ path: args.path, namespace: 'empty' })
            )
            build.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({
              contents: 'export const Logo=()=>null,TimeZones=Logo,HearingSettings=Logo'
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
      import {Context,SimpleModal} from './src/renderer/src/app'
      import Settings from './src/renderer/src/settings/Settings'
      const events=window.events=[]
      const who={id:'actor',rev:7,name:'모리',providerId:'local',tools:['memory'],voice:{enabled:false}}
      const providers=[{id:'fixture',kind:'ondevice',model:'local model',name:'예제 연결',hasKey:false}]
      window.mockInvoke=async(op,data)=>{
        if(op==='provider:list')return providers
        if(op==='character:save'){events.push([op,data.id,data.rev,data.profile.providerId,data.profile.voice.enabled]);return}
        throw new Error('unintended call '+op)
      }
      function Fixture(){
        const [sheet,open]=useState(null)
        const ctx={open,close:()=>open(null),route:{tab:'providers'},who,
          state:{settings:{nickname:''},providers},refresh:async()=>events.push(['refresh']),
          go:view=>events.push(['go',view]),newChat:id=>events.push(['new',id]),notify:t=>events.push(['notify',t])}
        return <Context.Provider value={ctx}><Settings/>{sheet&&<SimpleModal sheet={sheet}/>}</Context.Provider>
      }
      createRoot(document.getElementById('root')).render(<Fixture/>)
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
    const page = await browser.newPage()
    page.setDefaultTimeout(3500)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.route('**/*', (route) => route.abort())
    await page.setContent('<!doctype html><meta charset=utf-8><div id="root"></div>')
    await page.evaluate('window.aibo={invoke:(...a)=>window.mockInvoke(...a)}')
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text
    })
    const use = page
      .getByRole('article', { name: '예제 연결' })
      .getByRole('button', { name: '모리와 대화' })
    const modal = page.getByRole('dialog')
    await use.click()
    await modal.getByText(/승인한 기억/).waitFor()
    assert.deepEqual(await page.evaluate('window.events'), [])
    await modal.getByRole('button', { name: '취소' }).click()
    assert.deepEqual(await page.evaluate('window.events'), [])
    await use.click()
    await modal.getByRole('button', { name: '새 대화 열기' }).click()
    await modal.waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate('window.events'), [
      ['character:save', 'actor', 7, 'fixture', false],
      ['refresh'],
      ['go', 'chat']
    ])
    await page
      .getByRole('group', { name: '기본 도우미' })
      .getByRole('button', { name: '모리와 대화' })
      .click()
    await modal.getByRole('button', { name: '새 대화 열기' }).click()
    await modal.waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate('window.events.at(-1)'), ['new', 'actor'])
    assert.deepEqual(errors, [])
  }
)
