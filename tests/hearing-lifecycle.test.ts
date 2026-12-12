import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

// Run only the IPC and window lifecycle code. Neither Electron nor a filesystem or media backend
// can be reached from this fixture. The fake window has no display operations.
test('minimize, switch, companion and renderer exit close a call and reject late voice sends', async () => {
  const compiled = await build({
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    entryPoints: ['src/main/index.ts'],
    plugins: [
      {
        name: 'virtual-host',
        setup(build) {
          build.onResolve({ filter: /^\.{1,2}\// }, (args) => {
            if (
              (args.importer.endsWith('/main/index.ts') &&
                !['./windows', '../shared/domain'].includes(args.path)) ||
              args.path === './protocol'
            )
              return { path: args.path, external: true }
          })
        }
      }
    ],
    external: ['electron', 'zod']
  })
  const requireNode = createRequire(import.meta.url)
  const handlers = new Map<string, (...args: any[]) => Promise<{ ok: boolean }>>()
  let canRecord!: (w: any, permission: string, origin: string, meta: object) => boolean
  const nop = () => {}
  const app = Object.assign(new EventEmitter(), {
    setName: nop,
    setPath: nop,
    setAppUserModelId: nop,
    getPath: () => '/virtual',
    requestSingleInstanceLock: () => true,
    commandLine: { appendSwitch: nop },
    whenReady: async () => {},
    exit: () => assert.fail('virtual startup failed')
  })
  const recording = { capture: '', stop: 0, sent: 0, releases: 0 }
  const planner = { call: false, tick: nop }
  const events: any[] = []
  const virtual: WindowHost[] = []
  class WindowHost extends EventEmitter {
    minimized = false
    frame = { url: 'aibo://virtual' }
    webContents = Object.assign(new EventEmitter(), {
      id: virtual.length + 1,
      mainFrame: this.frame,
      setWindowOpenHandler: nop,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => this.frame.url,
      send: (_name: string, event: any) => events.push({ id: this.webContents.id, ...event })
    })
    constructor() {
      super()
      virtual.push(this)
    }
    static fromWebContents(web: any) {
      return virtual.find((w) => w.webContents === web)
    }
    getBounds() {
      return {}
    }
    isDestroyed() {
      return false
    }
    isVisible() {
      return true
    }
    isMinimized() {
      return this.minimized
    }
    loadURL() {}
  }
  const electron = {
    app,
    Menu: { setApplicationMenu: nop },
    protocol: { registerSchemesAsPrivileged: nop },
    ipcMain: { handle: (key: string, handler: any) => handlers.set(key, handler) },
    BrowserWindow: WindowHost,
    screen: {
      getPrimaryDisplay: () => ({ workAreaSize: { width: 1024, height: 780 } }),
      getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 780 } })
    },
    session: {
      defaultSession: {
        on: nop,
        setPermissionCheckHandler: (f: typeof canRecord) => {
          canRecord = f
        },
        setPermissionRequestHandler: nop,
        setDevicePermissionHandler: nop,
        setDisplayMediaRequestHandler: nop
      }
    }
  }
  class Empty {
    release() {}
    close() {}
  }
  class Store extends Empty {
    active = 'owner'
    activeChat = 'old'
    settings = { voiceAutoSend: true, companionSize: 220 }
  }
  class Desk extends Empty {
    planner = planner
    constructor(readonly store: Store) {
      super()
    }
    refresh() {}
    invoke(op: string) {
      if (op === 'chat:send') recording.sent++
      if (op === 'chat:new') this.store.activeChat = 'new'
    }
  }
  class Hearing extends Empty {
    release() {
      recording.capture = ''
      recording.releases++
    }
    async invoke(op: string, args: any) {
      recording.capture = op === 'hearing:start' ? args.id : ''
      return true
    }
  }
  class VoiceHost extends Empty {
    close() {
      recording.stop++
    }
  }
  const dependencies = {
    Store,
    Desk,
    Hearing,
    VoiceHost,
    Sekai: Empty,
    Connectors: Empty,
    Activity: Empty,
    Tasks: Empty,
    Knowledge: Empty,
    CalendarImport: Empty,
    receipt: nop,
    AmadeusSpeech: Empty,
    AmadeusLink: Empty,
    Providers: Empty,
    Surfaces: Empty,
    Project: Empty,
    Workroom: Empty,
    Assets: Empty,
    serve: nop,
    home: 'aibo://virtual',
    rendererPath: '/virtual',
    userError: () => 'rejected'
  }
  runInNewContext(compiled.outputFiles[0].text, {
    __dirname: '/virtual',
    process: { platform: 'linux', env: { AIBO_TEST: '1', AIBO_PROFILE: '/virtual' } },
    require: (name: string) => {
      if (name === 'electron') return electron
      if (name === 'node:fs') return { existsSync: () => false, mkdirSync: nop }
      if (name === 'node:fs/promises') return {}
      if (name === 'node:path' || name === 'zod') return requireNode(name)
      if (name.startsWith('.')) return dependencies
      throw new Error('unexpected dependency ' + name)
    },
    setInterval: nop,
    clearInterval: nop,
    console
  })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(virtual.length, 1)
  const main = virtual[0]
  const invoke = (op: string, data?: unknown) =>
    handlers.get('aibo:invoke')!({ sender: main.webContents, senderFrame: main.frame }, op, data)
  const permitted = () => canRecord(main.webContents, 'media', '', { mediaType: 'audio' })
  async function start(chatId = 'old') {
    assert.equal((await invoke('hearing:start', { id: 'fake' })).ok, true)
    assert.equal((await invoke('window:mic')).ok, true)
    assert.equal(permitted(), true)
    assert.equal((await invoke('app:call', { chatId, active: true })).ok, true)
    assert.equal(planner.call, true)
  }
  await start()
  await invoke('hearing:transcribe', { id: 'fake' })
  assert.equal(permitted(), false)
  await invoke('app:call', { chatId: 'old', active: false })
  await start()
  main.minimized = true
  main.emit('minimize')
  assert.equal(permitted(), false)
  assert.equal(planner.call, false)
  assert.equal(recording.capture, '')
  assert.equal((await invoke('window:mic')).ok, false)
  assert.equal((await invoke('chat:send', { voiceCall: true, chatId: 'old' })).ok, false)
  main.minimized = false
  await start()
  main.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
  assert.equal(planner.call, false)
  assert.equal(recording.releases, 1)
  assert.equal(permitted(), false)
  await start()
  await invoke('chat:new')
  assert.equal(planner.call, false)
  assert.equal(recording.capture, '')
  assert.equal(events.at(-1).stopPlayback, true)
  await start('new')
  assert.equal((await invoke('chat:send', { voiceCall: true, chatId: 'old' })).ok, false)
  assert.equal((await invoke('chat:send', { voiceCall: true, chatId: 'new' })).ok, true)
  await invoke('window:mini')
  assert.equal(virtual.length, 2)
  assert.equal(planner.call, false)
  assert.equal(recording.capture, '')
  assert.equal(events.at(-1).stopPlayback, true)
  assert.equal((await invoke('chat:send', { voiceCall: true, chatId: 'new' })).ok, false)
  assert.equal(recording.sent, 1)
  assert.equal((await invoke('hearing:start', { id: 'invisible' })).ok, false)
  const meter = { owner: 'owner', chatId: 'new', playing: true, level: 0.6 }
  assert.equal((await invoke('voice:level', { ...meter, text: 'no content' })).ok, false)
  assert.equal((await invoke('voice:level', meter)).ok, true)
  assert.equal(events.at(-1).id, 2)
  assert.equal(events.at(-1).level, 0.6)
  assert.ok(recording.stop >= 4)
  app.emit('will-quit')
})

test(
  'the desk invalidates old audio, ends speech on hangup and mirrors only levels to the active companion',
  { timeout: 20000 },
  async (t) => {
    const compiled = await build({
      bundle: true,
      write: false,
      outdir: 'virtual',
      format: 'iife',
      jsx: 'automatic',
      entryPoints: ['src/renderer/src/index.tsx'],
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'mock-view',
          setup(build) {
            build.onResolve({ filter: /^@fontsource|\.css$|^\.\/(Desktop|Modals)$/ }, (args) => ({
              path: args.path,
              namespace: 'virtual'
            }))
            build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => ({
              contents:
                args.path === './Desktop'
                  ? "import {useDesk} from './app'; export function Desktop(){window.t.app=useDesk();return null} export const Companion=Desktop"
                  : args.path === './Modals'
                    ? 'export const Modals=()=>null'
                    : '',
              resolveDir: process.cwd() + '/src/renderer/src'
            }))
          }
        }
      ]
    })
    const browser = await chromium
      .launch({ headless: true, args: ['--disable-background-networking'] })
      .catch((e) => {
        if (!String(e).includes("Executable doesn't exist")) throw e
        t.skip('Install the optional Playwright Chromium shell for the renderer check.')
        return null
      })
    if (!browser) return
    t.after(() => browser.close())
    const errors: string[] = []
    async function setup(mode: 'desk' | 'companion') {
      const page = await browser!.newPage()
      page.setDefaultTimeout(3000)
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.route('**/*', (r) => r.abort())
      await page.setContent('<!doctype html><meta charset=utf-8><div id="root"></div>')
      await page.addScriptTag({
        content: `
    const t=window.t={calls:[],meters:[],reads:[],started:0,stopped:0,events:new Set()}
    t.state={profiles:[{id:'a',voice:{enabled:false,engine:'local',volume:.8}},{id:'b',voice:{enabled:true,engine:'local',volume:.7}}],
      settings:{theme:'light',motion:'full'},chats:[{id:'one'},{id:'two'}],activeChat:'one',active:'a',companion:false,call:false}
    t.emit=e=>t.events.forEach(fn=>fn(e))
    t.answer=(id='one')=>t.emit({kind:'reply',message:{chatId:id,state:'ready',body:'테스트 문장'}})
    t.change=patch=>{Object.assign(t.state,patch);t.emit({kind:'refresh'})}
    window.aibo={mode:'${mode}',platform:'win32',on:f=>{t.events.add(f);return ()=>t.events.delete(f)},
      async invoke(op,data){
        if(op==='app:state')return structuredClone(t.state)
        if(op==='app:call'){t.calls.push(data);return}
        if(op==='voice:level'){t.meters.push(data);return}
        if(op==='voice:read'){
          t.reads.push(data)
          if(t.delay)await new Promise(r=>t.release=r)
          return Uint8Array.of(1,2,3)
        }
        if(op==='voice:stop')return
        throw Error('Unexpected IPC '+op)
      }}
    // Only a synthetic analyser and counters. Never create a real audio sink or speech engine.
    const node=()=>({connect(){},disconnect(){}})
    window.AudioContext=class{
      async resume(){}
      async close(){}
      async decodeAudioData(){return {}}
      createGain(){return {...node(),gain:{}}}
      createAnalyser(){return {...node(),getFloatTimeDomainData(signal){signal.fill(.09)}}}
      createBufferSource(){
        return {...node(),start(){t.started++;t.done=()=>this.onended()},stop(){t.stopped++}}
      }
    }
   `
      })
      await page.addScriptTag({
        content: compiled.outputFiles.find((f) => f.path.endsWith('.js'))!.text
      })
      await page.waitForFunction('!!window.t.app')
      return page
    }
    const desk = await setup('desk')
    const act = (s: string) => desk.evaluate('window.t.' + s)
    const wait = (s: string) => desk.waitForFunction('window.t.' + s)
    await act('app.call(true)')
    await wait('calls.length===1')
    await act('answer()')
    await wait('started===1')
    await act('app.call(false)')
    await wait('stopped===1')
    assert.deepEqual(await act('calls'), [
      { chatId: 'one', active: true },
      { chatId: 'one', active: false }
    ])
    await act('change({call:true})')
    await wait('app.state.call===true')
    await act('answer()')
    assert.equal(await act('reads.length'), 1)
    await act('delay=true')
    await act('app.speak("이전 대화")')
    await wait('release')
    await act('change({activeChat:"two"})')
    await wait('app.state.activeChat==="two"&&!window.t.app.speaking')
    await act('release()')
    await act('delay=false')
    await act('answer("one")')
    assert.equal(await act('started'), 1)
    await act('change({active:"b",companion:true})')
    await wait('app.who.id==="b"')
    await act('answer("two")')
    await wait('meters.some(x=>x.level>0)')
    const meter: any = await act('meters.at(-1)')
    assert.deepEqual(Object.keys(meter).sort(), ['chatId', 'level', 'owner', 'playing'])
    assert.equal(meter.owner, 'b')
    assert.equal(meter.chatId, 'two')
    assert.ok(meter.level > 0 && meter.level <= 1)
    const mini = await setup('companion')
    await mini.evaluate('t.change({active:"b",activeChat:"two",companion:true})')
    await mini.waitForFunction('t.app.state.activeChat==="two"')
    await mini.evaluate('t.answer("two")')
    assert.equal(await mini.evaluate('t.reads.length'), 0)
    await mini.evaluate('t.emit({kind:"voice-level",owner:"a",chatId:"one",playing:true,level:.9})')
    assert.equal(await mini.evaluate('t.app.level.current'), 0)
    await mini.evaluate('t.emit(' + JSON.stringify({ kind: 'voice-level', ...meter }) + ')')
    await mini.waitForFunction('t.app.speaking&&t.app.level.current>0')
    await act('done()')
    await wait('meters.at(-1).playing===false')
    const end: any = await act('meters.at(-1)')
    assert.equal(end.level, 0)
    await mini.evaluate('t.emit(' + JSON.stringify({ kind: 'voice-level', ...end }) + ')')
    await mini.waitForFunction('!t.app.speaking&&t.app.level.current===0')
    await act('change({companion:false,chats:[{id:"two",running:false}]})')
    await wait('app.state.companion===false')
    await act('app.call(true)')
    await act('change({chats:[{id:"two",running:true}]})')
    await wait('app.state.chats[0].running===true')
    await act('app.call(false)')
    await act('change({chats:[{id:"two",running:false}]})')
    await wait('app.state.chats[0].running===false')
    await act('answer("two")')
    assert.equal(await act('started'), 2)
    await act('app.go("settings")')
    await wait('app.route.view==="settings"')
    await act('answer("two")')
    assert.equal(await act('started'), 2)
    assert.deepEqual(errors, [])
  }
)
