import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

test(
  'a synthetic microphone exercises the actual AudioWorklet, pause, cancellation, and late grants',
  { timeout: 30_000 },
  async (t) => {
    const worklet = await readFile('src/renderer/src/hearing/capture.worklet.js', 'utf8')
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
      import {createRoot} from 'react-dom/client'
      import {MicButton,HearingSettings} from './src/renderer/src/hearing/Hearing'
      const test=window.test={streams:[],events:[],words:[],errors:[],granted:0,opening:0,received:[],listening:[],ends:0}
      function fakeStream() {
        const graph=new AudioContext({sampleRate:48000})
        const dest=graph.createMediaStreamDestination()
        const oscillator=graph.createOscillator()
        const gain=graph.createGain()
        gain.gain.value=0
        oscillator.frequency.value=250
        oscillator.connect(gain)
        gain.connect(dest)
        oscillator.start()
        graph.resume()
        test.say=()=>{
          const now=graph.currentTime
          // Each syllable lasts several analyser frames even when the input clock starts mid-frame.
          for(let i=0;i<6;i++)gain.gain.setValueAtTime(i%2?.05:.2,now+i*.1)
          gain.gain.setValueAtTime(0,now+.6)
        }
        test.streams.push(dest.stream)
        return dest.stream
      }
      const fakeDevices={
        async getUserMedia(options){
          if(test.events.at(-1)!=='window:mic')throw Error('missing app permission')
          test.opening++
          test.events.push('media')
          if(test.block){await new Promise(resolve=>{test.grant=resolve})}
          return fakeStream()
        },
        async enumerateDevices(){return [{kind:'audioinput',deviceId:'synthetic',label:'가상 마이크'}]}
      }
      Object.defineProperty(navigator,'mediaDevices',{value:fakeDevices})
      test.stopped=()=>test.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))
      const handlers=new Set()
      test.interrupt=()=>handlers.forEach(f=>f({kind:'capture',type:'stop'}))
      test.hidden=(value)=>{
        Object.defineProperty(document,'hidden',{configurable:true,value})
        document.dispatchEvent(new Event('visibilitychange'))
      }
      window.aibo={on(f){handlers.add(f);return ()=>handlers.delete(f)},async invoke(op,args){
        test.events.push(op)
        if(op==='hearing:status')return {mode:'off',language:'ko',windowsInstaller:true}
        if(op==='hearing:install'){
          test.install=args
          return {mode:'cli',kit:args.kit,language:args.language,windowsInstaller:true}
        }
        if(op==='window:mic'){test.granted++;return}
        if(op==='hearing:transcribe'){
          if(!test.stopped())throw new Error('microphone still recording during recognition')
          if(!(args.pcm instanceof Uint8Array))throw new Error('invalid audio')
          test.received.push(args.pcm.length)
          if(test.delay){await new Promise(resolve=>test.reply=resolve)}
          return '합성 음성'
        }
        if(op==='hearing:start'||op==='hearing:cancel')return true
        throw Error('unexpected call')
      }}
      const root=createRoot(document.querySelector('#app'))
      const props={busy:false,continuous:false}
      test.render=extra=>{
        Object.assign(props,extra)
        root.render(<>
          <MicButton {...props} notify={e=>test.errors.push(e)} onText={s=>test.words.push(s)}
            onEnd={()=>test.ends++} onListening={v=>test.listening.push(v)}/>
          <HearingSettings notify={()=>{}} onDevice={id=>test.device=id}/>
        </>)
      }
      test.render({})
    `
      }
    })
    const browser = await chromium
      .launch({
        headless: true,
        args: ['--disable-background-networking', '--autoplay-policy=no-user-gesture-required']
      })
      .catch((e) => {
        if (!String(e).includes("Executable doesn't exist")) throw e
        t.skip('Install the optional Playwright Chromium shell to run the renderer check.')
        return null
      })
    if (!browser) return
    try {
      const page = await browser.newPage({ viewport: { width: 318, height: 630 } })
      page.setDefaultTimeout(5000)
      const failures: string[] = []
      page.on('pageerror', (e) => failures.push(e.message))
      // Worklet module loads bypass page route interception. Serve only fixtures on loopback.
      const host = createServer((req, res) => {
        if (req.url === '/capture.worklet.js') {
          res.setHeader('Content-Type', 'application/javascript')
          res.end(worklet)
        } else if (req.url === '/index.html') {
          res.setHeader('Content-Type', 'text/html')
          res.end('<!doctype html><meta charset=utf-8><div id="app"></div>')
        } else {
          res.writeHead(404)
          res.end()
        }
      })
      await new Promise<void>((done) => host.listen(0, '127.0.0.1', done))
      t.after(() => {
        host.closeAllConnections()
        host.close()
      })
      const address = host.address()
      assert.ok(address && typeof address !== 'string')
      const origin = 'http://127.0.0.1:' + address.port
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
      )
      await page.goto(origin + '/index.html')
      await page.addStyleTag({
        content: bundle.outputFiles.find((f) => f.path.endsWith('.css'))!.text
      })
      await page.addScriptTag({
        content: bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text
      })
      const mic = page.locator('.ah-mic')
      const wait = async (s: string) => {
        await page.waitForFunction('window.test.errors.length || window.test.' + s)
        assert.deepEqual(await page.evaluate('window.test.errors'), [])
      }
      const exec = (s: string) => page.evaluate('window.test.' + s)
      await page.getByRole('button', { name: '장치 찾기' }).waitFor()
      assert.equal(await exec('opening'), 0)
      await page.getByText('받아 둔 설치 파일 사용').click()
      await page.getByText('ggml-small-q5_1.bin', { exact: true }).waitFor()
      await page.getByRole('combobox', { name: '다국어 모델' }).selectOption('base')
      await page.getByText('ggml-base-q5_1.bin', { exact: true }).waitFor()
      await page.getByRole('button', { name: '폴더 선택 및 설치' }).click()
      await wait('install')
      assert.deepEqual(await exec('install'), {
        approved: true,
        kit: 'base',
        language: 'ko',
        cache: true
      })
      assert.equal(await exec('opening'), 0)
      assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true)
      await page.getByRole('button', { name: '장치 찾기' }).click()
      await page.getByRole('combobox', { name: '마이크' }).selectOption('synthetic')
      assert.equal(await exec('device'), 'synthetic')
      assert.equal(await exec('stopped()'), true)

      await mic.click()
      await wait('listening.at(-1)===true')
      await exec('say()')
      await wait('words.length===1')
      assert.equal(await exec('stopped()'), true)
      assert.equal(await exec('ends'), 1)
      assert.deepEqual(await exec('listening'), [true, false])
      assert.ok(Number(await exec('received[0]')) >= 18000)

      await exec('render({continuous:true})')
      await page.getByRole('button', { name: '연속 듣기 시작' }).click()
      await wait('listening.at(-1)===true')
      await exec('render({busy:true})')
      await wait('stopped()')
      await page.locator('.ah-mic[data-phase=paused]').waitFor()
      assert.equal(await exec('ends'), 1)
      const requests = await exec('opening')
      await exec('render({busy:false})')
      await wait('listening.at(-1)===true')
      assert.equal(await exec('opening'), Number(requests) + 1)
      await exec('delay=true')
      await exec('say()')
      await wait('reply')
      await mic.click()
      await exec('reply()')
      await wait('ends===2')

      await exec('block=true')
      await mic.click()
      await wait('grant')
      await mic.click()
      await exec('grant()')
      await wait('streams.length===5')
      await wait('stopped()')
      assert.equal(await exec('ends'), 3)
      await exec('block=false')
      await mic.click()
      await wait('listening.at(-1)===true')
      await exec('interrupt()')
      await wait('stopped()')
      assert.equal(await exec('ends'), 4)
      await mic.click()
      await wait('listening.at(-1)===true')
      await exec('hidden(true)')
      await wait('stopped()')
      await exec('hidden(false)')
      await page.locator('.ah-mic[data-phase=idle]').waitFor()
      assert.equal(await exec('ends'), 5)
      await mic.click()
      await wait('listening.at(-1)===true')
      await exec('render({busy:true})')
      await page.locator('.ah-mic[data-phase=paused]').waitFor()
      await exec('interrupt()')
      await exec('render({busy:false})')
      await page.locator('.ah-mic[data-phase=idle]').waitFor()
      assert.equal(await exec('ends'), 6)
      assert.equal(await exec('stopped()'), true)
      assert.equal(await exec('opening'), await exec('granted'))
      assert.deepEqual(await exec('words'), ['합성 음성'])
      assert.deepEqual(await exec('errors'), [])
      assert.deepEqual(failures, [])
    } finally {
      await browser.close()
    }
  }
)
