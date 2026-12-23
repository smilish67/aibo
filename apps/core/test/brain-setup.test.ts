import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import type { DesktopStatus } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { fixture } from './fixture.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { askAibo } from '../src/agents/aibo.ts'
import { machines, terminal } from '../src/desktop/host.ts'
import { defaultModel } from '../src/agents/choice.ts'

// POSIX mock executables only. Never enumerate a Windows user's distributions.
test(
  'desktop discovery, catalog, profile and session defaults',
  { skip: process.platform === 'win32' },
  async (t) => {
    const previous = process.env
    const home = previous.HOME
    const data = await mkdtemp(join(tmpdir(), 'aibo-discovery-'))
    // os.homedir also reads the native environment, independent of the JS object.
    previous.HOME = data
    process.env = {
      HOME: data,
      PATH: data,
      TMPDIR: data,
      AIBO_DESKTOP_TOKEN: randomBytes(32).toString('hex')
    }
    const { app, base, ctx, actor, db, w } = await fixture(t, [installDesktop], data)
    t.after(async () => {
      process.env = previous
      if (home === undefined) delete process.env.HOME
      else process.env.HOME = home
      await rm(data, { recursive: true, force: true })
    })
    const url = base + '/desktop'
    const read = async (refresh = false): Promise<DesktopStatus> => {
      const response = await app.inject({ url: url + (refresh ? '?refresh=1' : '') })
      assert.equal(response.statusCode, 200)
      return response.json()
    }
    const put = (settings: object, character: string) =>
      app.inject({ method: 'PUT', url, payload: { settings, character } })
    const blank = await read(true)
    assert.equal(blank.configured, false)
    assert.deepEqual(blank.machines[0].agents, [])
    assert.deepEqual(blank.settings.brain, { agent: 'off', host: 'local' })
    assert.deepEqual(blank.settings.session, { agent: 'shell' })
    assert.equal(await askAibo(ctx, actor, ''), undefined)
    const agy = join(data, 'agy')
    await writeFile(
      agy,
      `#!/bin/sh
[ "$#" = 1 ] && [ "$1" = models ] && [ -z "$AIBO_DESKTOP_TOKEN" ] || exit 1
printf ' gemini-4-neon-high  \\t Gemini Neon (High) \\r\\nblank\\t  \\nextra\\tName\\tignored\\n--flag\\tInvalid\\nfoo:low\\tLow\\nfoo:low\\tLow\\n'
`,
      { mode: 0o700 }
    )
    await writeFile(join(data, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    const first = await read(true)
    const neon = { agent: 'agy', model: 'gemini-4-neon-high' }
    assert.deepEqual(first.settings.brain, { ...neon, host: 'local' })
    assert.deepEqual(first.settings.session, neon)
    const list = url + '/models?host=local'
    assert.deepEqual((await app.inject({ url: list })).json(), [
      { id: defaultModel, name: 'Gemini Neon (High)' },
      { id: 'foo:low', name: 'Low' }
    ])
    const preferences: DesktopStatus['settings'] = {
      ...first.settings,
      brain: { agent: 'codex', host: 'local' },
      session: { agent: 'agy', model: 'foo:low' }
    }
    assert.equal((await put(preferences, first.character)).statusCode, 200)
    assert.deepEqual((await read()).settings, preferences)
    for (const bad of [
      { ...preferences, brain: { ...first.settings.brain, model: 'retired' } },
      { ...preferences, session: { agent: 'agy' as const, model: 'not-in-catalog' } }
    ]) {
      const denied = await put(bad, first.character)
      assert.equal(denied.statusCode, 422)
      assert.deepEqual((await read()).settings, preferences)
    }
    assert.deepEqual((await terminal('local', data, preferences.session)).args, ['--model', 'foo:low'])
    assert.equal(
      (await put({ ...preferences, session: { agent: 'codex', model: '--unsafe' } }, first.character))
        .statusCode,
      400
    )
    await db.rows(sql`INSERT INTO characters(id, workspace_id, name, handle, model_mount_path, tts_voice_id,
    tts_config_json, persona_prompt, emotion_map_json, manifest_json, is_active)
    VALUES ('sample', ${w}, '봄', 'spring', '', '', '{}', 'persona', '{}', '{}', 1)`)
    assert.equal((await put(preferences, first.character)).statusCode, 409)
    assert.deepEqual((await read()).settings.brain, first.settings.brain)
    assert.equal((await put({ ...preferences, brain: blank.settings.brain }, 'spring')).statusCode, 200)
    assert.equal(await askAibo(ctx, actor, ''), undefined)
    assert.deepEqual(await db.one(sql`SELECT name, persona_prompt FROM characters WHERE is_active=1`), {
      name: '봄',
      persona_prompt: 'persona'
    })
    await db.rows(sql`UPDATE characters SET is_active=0 WHERE id='sample'`)
    assert.deepEqual((await read()).settings, preferences)
    await unlink(agy)
    await assert.rejects(terminal('local', data, first.settings.session), { code: 'missing_tool' })
    assert.equal((await app.inject({ url: list })).statusCode, 422)
    assert.deepEqual((await read(true)).machines[0].agents, ['codex'])
    assert.equal((await put(preferences, first.character)).statusCode, 422)
    assert.equal((await put(blank.settings, first.character)).statusCode, 200)
    actor.role = 'member'
    assert.equal((await app.inject({ url: list })).statusCode, 403)
  }
)

test(
  'connection check uses the draft in isolation, never prompts, forgets errors and preserves saved choices',
  { skip: process.platform === 'win32' },
  async (t) => {
    const previous = process.env
    const home = previous.HOME
    const data = await mkdtemp(join(tmpdir(), 'aibo-brain-check-'))
    previous.HOME = data
    process.env = {
      HOME: data,
      PATH: data,
      TMPDIR: data,
      AIBO_DESKTOP_TOKEN: randomBytes(32).toString('hex')
    }
    const { app, base, ctx, actor } = await fixture(t, [installDesktop], data)
    t.after(async () => {
      process.env = previous
      if (home === undefined) delete process.env.HOME
      else process.env.HOME = home
      await rm(data, { recursive: true, force: true })
    })
    const path = (name: string) => join(data, name)
    const mode = (s: string) => writeFile(path('behavior'), s)
    const url = base + '/desktop'
    const agy = { agent: 'agy', host: 'local' }
    const codex = { agent: 'codex', host: 'local' }
    const post = (payload: object) => app.inject({ method: 'POST', url: url + '/brain/check', payload })
    async function probe(payload: object, status: string) {
      const res = await post(payload)
      assert.equal(res.statusCode, 200)
      assert.equal(res.headers['cache-control'], 'no-store')
      assert.deepEqual(res.json(), { status })
    }
    await writeFile(
      path('agy'),
      '#!' +
        process.execPath +
        '\n' +
        String.raw`
const fs = require('node:fs')
const home = process.env.HOME
const mode = fs.readFileSync(home + '/behavior','utf8')
const trace = name => fs.appendFileSync(home + '/trace',name + '\n')
if(process.env.AIBO_DESKTOP_TOKEN || process.argv[2]!=='acp' || !process.argv.includes('--sandbox')) process.exit(1)
const sessionId='local-session'
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params,result}=JSON.parse(line)
  const send=o=>console.log(JSON.stringify({jsonrpc:'2.0',...o}))
  const ok=result=>send({id,result})
  if(!method){
    if(id!==901 || result?.outcome?.outcome!=='cancelled') process.exit(2)
    trace('refused')
    return
  }
  trace(method)
  if(method==='initialize'){
    if(mode==='chatty'){
      console.log('A new version is available')
      send({id:77,result:{}})
    }
    return ok({protocolVersion:1,agentCapabilities: mode==='auth' ? {auth:{status:true}} : {}})
  }
  if(method==='auth/status') return ok({state:'unauthenticated'})
  if(method==='session/new'){
    if(params.cwd!==process.cwd() || params.mcpServers.length || fs.readdirSync(process.cwd()).length)process.exit(3)
    if(mode==='slow'){
      fs.writeFileSync(home+'/started','')
      const timer=setInterval(()=>{
        if(!fs.existsSync(home+'/release'))return
        clearInterval(timer)
        ok({sessionId,models:{availableModels:[{modelId:'gemini-4-neon-high'}]}})
      },15)
      return
    }
    if(mode==='login')return send({id,error:{code:-32000,message:'SENSITIVE'}})
    if(mode==='crash')return send({id,error:{code:-32603,message:'SENSITIVE'}})
    return ok({sessionId,models:{availableModels:[{modelId:'gemini-4-neon-high'},{modelId:'other'}]}})
  }
  if(params.sessionId!==sessionId)process.exit(4)
  if(method==='session/set_model'){
    trace('selected '+params.modelId)
    if(mode==='reject')return send({id,error:{code:-32602,message:'SENSITIVE'}})
    return ok({})
  }
  if(method==='session/set_mode' && params.modeId==='plan'){
    send({id:901,method:'session/request_permission',params:{sessionId}})
    return ok({})
  }
  if(method==='session/prompt'){
    send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'연결이 돌아왔어요.'}}}})
    return ok({stopReason:'end_turn'})
  }
  process.exit(5)
})
`,
      { mode: 0o700 }
    )
    await writeFile(
      path('codex'),
      '#!' +
        process.execPath +
        '\n' +
        String.raw`
const fs = require('node:fs'), path = require('node:path')
const home = path.dirname(process.argv[1])
const mode = fs.readFileSync(home + '/behavior','utf8')
if(process.env.AIBO_DESKTOP_TOKEN || process.argv.slice(2).join(' ')!=='app-server') process.exit(1)
// Nothing of the user's own set-up, but the same login.
if(fs.readlinkSync(process.env.CODEX_HOME+'/auth.json')!==home+'/.codex/auth.json' || fs.readdirSync(process.env.CODEX_HOME).length!==1) process.exit(2)
if(mode==='crash') process.exit(3)
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line)
  const ok=result=>console.log(JSON.stringify({id,result}))
  if(method==='initialize') return ok({})
  if(method==='initialized') return
  if(method==='account/read') return ok({account: mode==='login' ? null : {type:'SENSITIVE'}, requiresOpenaiAuth:true})
  if(method==='thread/start' && params.sandbox==='read-only' && params.approvalPolicy==='untrusted' && !params.config.mcp_servers) return ok({thread:{id:'t'}})
  process.exit(4)
})
`,
      { mode: 0o700 }
    )
    const read = async () => (await app.inject({ url: url + '?refresh=1' })).json()
    const initial = await read()
    assert.equal(initial.settings.brain.model, defaultModel)
    const saved = { ...initial.settings, session: { agent: 'shell' } }
    assert.equal(
      (
        await app.inject({
          method: 'PUT',
          url,
          payload: { settings: saved, character: initial.character }
        })
      ).statusCode,
      200
    )
    for (const bad of [
      { ...agy, agent: 'off' },
      { ...agy, model: '--flag' },
      { ...agy, host: '/tmp' },
      { ...agy, prompt: 'ignored' }
    ]) {
      assert.equal((await post(bad)).statusCode, 400)
    }
    actor.role = 'member'
    assert.equal((await post(agy)).statusCode, 403)
    actor.role = 'owner'
    await probe({ ...agy, host: 'wsl:unknown' }, 'missing_tool')
    await mode('auth')
    await probe(agy, 'login_required')
    assert.equal(await readFile(path('trace'), 'utf8'), 'initialize\nauth/status\n')
    await mode('login')
    await probe(agy, 'login_required')
    await probe(codex, 'login_required')
    await mode('crash')
    await probe(codex, 'unavailable')
    await probe(agy, 'unavailable')
    await mode('reject')
    await probe(agy, 'unavailable')
    // What it was not asked for is no answer.
    await mode('chatty')
    await probe(agy, 'ready')
    await mode('slow')
    const first = post(agy).then((reply) => reply.json())
    try {
      const deadline = Date.now() + 5000
      while ((await readFile(path('started')).catch(() => null)) === null) {
        assert.ok(Date.now() < deadline, 'The simulated agent never started')
        await delay(15)
      }
      await probe(codex, 'busy')
      assert.deepEqual((await read()).settings, saved)
    } finally {
      await writeFile(path('release'), '')
    }
    assert.deepEqual(await first, { status: 'ready' })
    await mode('ok')
    await probe({ ...agy, model: 'absent' }, 'unsupported_model')
    await probe({ ...agy, model: 'other' }, 'ready')
    await probe(agy, 'ready')
    await probe(codex, 'ready')
    const trace = await readFile(path('trace'), 'utf8')
    assert.match(trace, /selected other/)
    assert.match(trace, /selected gemini-4-neon-high/)
    assert.match(trace, /refused/)
    assert.doesNotMatch(trace, /session\/prompt/)
    const after = await read()
    assert.deepEqual(after.settings, saved)
    assert.equal(await askAibo(ctx, actor, '아까의 대화를 이어 줘'), '연결이 돌아왔어요.')
    await unlink(path('agy'))
    await probe(agy, 'missing_tool')
    assert.deepEqual((await read()).settings, saved)
  }
)

test(
  'with Codex alone it is Aibo and the usual agent, and lists its own models',
  { skip: process.platform === 'win32' },
  async (t) => {
    const previous = process.env
    const home = previous.HOME
    const data = await mkdtemp(join(tmpdir(), 'aibo-codex-only-'))
    previous.HOME = data
    process.env = {
      HOME: data,
      PATH: data,
      TMPDIR: data,
      AIBO_DESKTOP_TOKEN: randomBytes(32).toString('hex')
    }
    const { app, base } = await fixture(t, [installDesktop], data)
    t.after(async () => {
      process.env = previous
      if (home === undefined) delete process.env.HOME
      else process.env.HOME = home
      await rm(data, { recursive: true, force: true })
    })
    const mode = (s: string) => writeFile(join(data, 'behavior'), s)
    await mode('ok')
    await writeFile(
      join(data, 'codex'),
      '#!' +
        process.execPath +
        '\n' +
        String.raw`
const fs = require('node:fs'), path = require('node:path')
const mode = fs.readFileSync(path.dirname(process.argv[1]) + '/behavior','utf8')
if(process.env.AIBO_DESKTOP_TOKEN || process.argv.slice(2).join(' ')!=='app-server' || mode==='crash') process.exit(1)
const model = (id, displayName, hidden = false) => ({id, displayName, hidden})
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {id,method,params}=JSON.parse(line)
  const ok=result=>console.log(JSON.stringify({id,result}))
  if(method==='initialize') return ok({})
  if(method==='initialized') return
  if(method!=='model/list') process.exit(2)
  if(params.cursor==='next') return ok({data:[model('gpt-b','B'), model('--flag','Invalid')], nextCursor:null})
  ok({data:[model('gpt-z','Zed'), model('gpt-secret','Secret',true)], nextCursor:'next'})
})
`,
      { mode: 0o700 }
    )
    await machines(true)
    const url = base + '/desktop'
    const read = async (): Promise<DesktopStatus> =>
      (await app.inject({ url: url + '?refresh=1' })).json()
    const first = await read()
    assert.deepEqual(first.settings.brain, { agent: 'codex', host: 'local' })
    assert.deepEqual(first.settings.session, { agent: 'codex' })
    const list = (agent?: string) =>
      app.inject({ url: url + '/models?host=local' + (agent ? '&agent=' + agent : '') })
    assert.deepEqual((await list('codex')).json(), [
      { id: 'gpt-z', name: 'Zed' },
      { id: 'gpt-b', name: 'B' }
    ])
    // Without a word about it the question is about AGY, which is not here.
    assert.equal((await list()).statusCode, 422)
    assert.equal((await list('claude')).statusCode, 400)
    const put = (settings: object) =>
      app.inject({ method: 'PUT', url, payload: { settings, character: first.character } })
    const chosen = {
      ...first.settings,
      brain: { agent: 'codex', host: 'local', model: 'gpt-b' },
      session: { agent: 'codex', model: 'gpt-z' }
    }
    assert.equal((await put(chosen)).statusCode, 200)
    for (const bad of [
      { ...chosen, brain: { ...chosen.brain, model: 'retired' } },
      { ...chosen, session: { agent: 'codex', model: 'gpt-secret' } }
    ])
      assert.equal((await put(bad)).statusCode, 422)
    assert.deepEqual((await read()).settings, chosen)
    await mode('crash')
    const failed = await list('codex')
    assert.equal(failed.statusCode, 503)
    // A list that can't be read is no reason to refuse a model.
    await read()
    assert.equal(
      (await put({ ...chosen, brain: { ...chosen.brain, model: 'typed-by-hand' } })).statusCode,
      200
    )
  }
)
