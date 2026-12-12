import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

test(
  'the voice picker and microphone settings expose only approved local voices and preserve manual preview',
  { timeout: 15000 },
  async (t) => {
    const bundle = await build({
      bundle: true,
      write: false,
      outdir: 'virtual',
      format: 'iife',
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      stdin: {
        loader: 'tsx',
        resolveDir: process.cwd(),
        contents: `
      import {createRoot} from 'react-dom/client'
      import {HearingSettings} from './src/renderer/src/hearing/HearingSettings'
      import {useVoices,useSpeaker} from './src/renderer/src/voice'
      const root=createRoot(document.querySelector('#app'))
      function Fixture(){
        const voices=useVoices()
        const speaker=useSpeaker(undefined,msg=>window.errors.push(msg))
        const preview=()=>{
          const voice=voices.find(v=>v.engine==='amadeus')
          speaker.speak('テストです。',{engine:voice.engine,voice:voice.id,language:voice.lang,
            rate:1.1,pitch:1,volume:.7,enabled:false})
        }
        return <><HearingSettings notify={()=>{}}/>
         <output>{voices.map(v=>v.engine+'/'+v.label).join(',')}</output>
         <button onClick={preview}>발음 확인</button><button onClick={speaker.stop}>읽기 중단</button></>
      }
      window.show=value=>{
        window.approved=value
        root.render(<Fixture key={String(value)}/>)
      }
      window.show(false)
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
    const page = await browser.newPage({ viewport: { width: 350, height: 570 } })
    page.setDefaultTimeout(3500)
    const problems: string[] = []
    page.on('pageerror', (e) => problems.push(String(e)))
    await page.route('**/*', (r) => r.abort())
    await page.setContent('<!doctype html><meta charset=utf-8><div id="app"></div>')
    await page.addScriptTag({
      content: `
    window.calls=[]
    window.errors=[]
    window.played=[]
    window.stops=0
    Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return []},addEventListener(){},removeEventListener(){}}})
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia(){throw Error('no device access')}}})
    const node=()=>({connect(){},disconnect(){}})
    window.AudioContext=class{
      async resume(){}
      async close(){}
      async decodeAudioData(){return {}}
      createGain(){return {...node(),gain:{}}}
      createAnalyser(){return {...node(),getFloatTimeDomainData(s){s.fill(.06)}}}
      createBufferSource(){return {...node(),playbackRate:{},detune:{},start(){played.push(this.playbackRate.value)},stop(){window.stops++}}}
    }
    window.aibo={platform:'win32',async invoke(op,args){
      calls.push({op,args})
      if(op==='hearing:status')return {mode:'off',language:'ko',windowsInstaller:true,amadeus:approved}
      if(op==='hearing:save')return {mode:args.mode,language:args.language,windowsInstaller:true,amadeus:approved}
      if(op==='voice:list')return [{name:'가상 기기',lang:'ko-KR'},
        ...(approved?[{name:'Amadeus · 일본어',lang:'ja-JP',engine:'amadeus'}]:[])]
      if(op==='voice:read'&&approved)return new Uint8Array([1,2,3])
      if(op==='voice:stop')return
      throw Error('unexpected IPC '+op)
    }}
  `
    })
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text
    })
    const choice = page.getByRole('combobox', { name: '인식 방식' })
    await page.getByText('local/가상 기기').waitFor()
    assert.equal(await choice.locator('option[value=amadeus]').count(), 0)
    assert.equal(await choice.inputValue(), 'install')
    await page.evaluate('window.show(true)')
    await page.getByText(/amadeus\/Amadeus/).waitFor()
    assert.equal(await choice.inputValue(), 'amadeus')
    assert.equal(await choice.locator('option[value=install]').count(), 1)
    const save = page.getByRole('button', { name: '음성 입력 저장' })
    assert.equal(await save.isDisabled(), true)
    await page.getByRole('checkbox').check()
    await save.click()
    await page.getByText('Amadeus · 한국어').waitFor()
    assert.deepEqual(
      await page.evaluate("window.calls.filter(v=>v.op==='hearing:save').map(v=>v.args)"),
      [{ mode: 'amadeus', language: 'ko', approved: true }]
    )
    await page.getByRole('button', { name: '발음 확인' }).click()
    await page.waitForFunction('window.played.length===1')
    assert.deepEqual(await page.evaluate('window.played'), [1.1])
    assert.equal(
      await page.evaluate("window.calls.find(v=>v.op==='voice:read').args.engine"),
      'amadeus'
    )
    await page.getByRole('button', { name: '읽기 중단' }).click()
    assert.equal(await page.evaluate('window.stops'), 1)
    await page.evaluate('window.show(false)')
    await page.getByText('local/가상 기기', { exact: true }).waitFor()
    assert.equal(await choice.locator('option[value=amadeus]').count(), 0)
    assert.deepEqual(await page.evaluate('window.errors'), [])
    assert.deepEqual(problems, [])
  }
)
