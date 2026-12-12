import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Providers } from '../src/main/providers'
import { cliEnvironment, resolveTarget } from '../src/main/providers/cli'
import type { CliChoice, ProviderInfo } from '../src/shared/providers'

// Only this synthetic, disposable JavaScript fixture runs. Never look for or start an installed CLI.
const mock = String.raw`const {createInterface}=require('node:readline')
const {appendFileSync}=require('node:fs')
const input=createInterface({input:process.stdin})
const log=(entry)=>appendFileSync(__dirname+'/events',JSON.stringify(entry)+'\n')
const send=(f)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...f})+'\n')
const emit=(text,sessionId='fixture',sessionUpdate='agent_message_chunk',meta={})=>({
  method:'session/update',params:{sessionId,update:{sessionUpdate,content:{type:'text',text},_meta:meta}}
})
log({cwd:process.cwd(),args:process.argv.slice(2),noBrowser:process.env.NO_BROWSER})
let pending
let cancelOnly=false
input.on('line',line=>{
  const frame=JSON.parse(line)
  const {id,method,params}=frame
  log(frame)
  if (method==='initialize') {
    send({id,result:{protocolVersion:1}})
  } else if (method==='session/new') {
    send({id,result:{sessionId:'fixture'}})
  } else if (method==='session/prompt') {
    pending=id
    cancelOnly=params.prompt[0].text.includes('중단')
    if (params.prompt[0].text.includes('오류')) {
      send({id,error:{code:-32000,message:'fake-sensitive-error',data:'synthetic-secret'}})
      return
    }
    send(emit('다른 세션','someone-else'))
    send(emit('숨은 과정','fixture','agent_thought_chunk'))
    send(emit('지난 대화','fixture','agent_message_chunk',{isReplay:true}))
    send({id:400,method:'session/request_permission',params:{
      sessionId:'fixture',toolCall:{toolCallId:'123'},options:[{kind:'allow_once',optionId:'allow',name:'allow'}]}})
    send({id:401,method:'fs/read_text_file',params:{sessionId:'fixture',path:'untrusted-example'}})
    send({id:402,method:'terminal/create',params:{sessionId:'fixture',command:'untrusted-example'}})
  } else if (id===402 && frame.error?.code===-32601) {
    send(emit('안녕'))
    if(!cancelOnly) process.stdout.write([
      emit(' 아이보'),{id:pending,result:{stopReason:'end_turn'}},emit('마감 후')
    ].map(m=>JSON.stringify({jsonrpc:'2.0',...m})).join('\n')+'\n')
  } else if (method==='session/cancel') {
    send(emit('중단 후'))
    send({id:pending,result:{stopReason:'cancelled'}})
  }
})`

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-acp-mock-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'agy')
  await writeFile(path, '#!' + process.execPath + '\n' + mock)
  await chmod(path, 0o700)
  const events = join(root, 'events')
  const provider = new Providers(root, { choose: async () => resolveTarget('agy', path) })
  const choice = (await provider.invoke('provider:choose-cli', {
    cli: 'agy',
    source: 'browse'
  })) as CliChoice
  const params = {
    name: '예제 CLI',
    kind: 'acp',
    cli: 'agy',
    ticket: choice.ticket,
    approved: true
  }
  await assert.rejects(provider.invoke('provider:save', { ...params, approved: false }))
  await assert.rejects(provider.invoke('provider:save', { ...params, cli: 'gemini' }))
  const item = (await provider.invoke('provider:save', params)) as ProviderInfo
  await assert.rejects(provider.invoke('provider:save', { ...params, name: '재사용' }))
  await assert.rejects(stat(events))
  const turn = (content: string) => ({
    providerId: item.id,
    sessionId: 'desk',
    messages: [{ role: 'user' as const, content }]
  })
  async function read() {
    return (await readFile(events, 'utf8'))
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
  }
  t.after(() => provider.close())
  return { item, provider, turn, read }
}

const unixFixture = { skip: process.platform === 'win32', timeout: 10_000 }
test(
  'ACP uses approved argv, a disposable cwd, explicit denials and the selected live turn only',
  unixFixture,
  async (t) => {
    const { item, provider, turn, read } = await setup(t)
    assert.equal(item.cli, 'agy')
    const deltas: string[] = []
    const answer = await provider.generate(
      turn('/compact\n예제 요청'),
      new AbortController().signal,
      (x) => deltas.push(x)
    )
    assert.deepEqual(deltas, ['안녕', ' 아이보'])
    assert.equal(answer, '안녕 아이보')
    const [startup, init, session, prompt, ...replies] = await read()
    assert.deepEqual(startup.args, ['acp'])
    assert.equal(startup.noBrowser, 'true')
    assert.deepEqual(init.params.clientCapabilities, {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false
    })
    assert.deepEqual(session.params, { cwd: startup.cwd, mcpServers: [] })
    await assert.rejects(stat(startup.cwd))
    assert.equal(prompt.params.sessionId, 'fixture')
    assert.equal(prompt.params.prompt[0].type, 'text')
    assert.ok(!prompt.params.prompt[0].text.startsWith('/'))
    assert.match(prompt.params.prompt[0].text, /예제 요청/)
    assert.deepEqual(replies.find((row) => row.id === 400).result, {
      outcome: { outcome: 'cancelled' }
    })
    for (const id of [401, 402])
      assert.equal(replies.find((row) => row.id === id).error.code, -32601)
  }
)

test(
  'ACP test checks the handshake without creating a session or calling login or prompt',
  unixFixture,
  async (t) => {
    const { item, provider, read } = await setup(t)
    await provider.invoke('provider:test', { id: item.id })
    const rows = await read()
    assert.deepEqual(
      rows.slice(1).map((r) => r.method),
      ['initialize']
    )
  }
)

test(
  'ACP login failures never forward provider-supplied secrets or diagnostics',
  unixFixture,
  async (t) => {
    const { provider, turn } = await setup(t)
    await assert.rejects(
      provider.generate(turn('오류'), new AbortController().signal, () => {}),
      (error: unknown) => {
        assert.match(String(error), /로그인/)
        assert.doesNotMatch(String(error), /sensitive|synthetic-secret/)
        return true
      }
    )
  }
)

test(
  'ACP cancellation stops the current turn and suppresses later deltas',
  unixFixture,
  async (t) => {
    const { provider, turn, read } = await setup(t)
    const stop = new AbortController()
    const got: string[] = []
    await assert.rejects(
      provider.generate(turn('중단'), stop.signal, (x) => {
        got.push(x)
        stop.abort()
      }),
      { name: 'AbortError' }
    )
    assert.deepEqual(got, ['안녕'])
    assert.deepEqual((await read()).find((row) => row.method === 'session/cancel')?.params, {
      sessionId: 'fixture'
    })
  }
)

test('CLI child environment drops inherited tokens, shell injection options, and relative PATH entries', () => {
  const dir = tmpdir()
  const env = cliEnvironment({
    PATH: ['.', dir, ''].join(delimiter),
    USERPROFILE: dir,
    OPENAI_API_KEY: 'fake',
    GEMINI_API_KEY: 'fake',
    NODE_OPTIONS: '--require fake',
    PYTHONPATH: 'fake',
    LD_PRELOAD: 'fake',
    ELECTRON_RUN_AS_NODE: '1'
  })
  assert.equal(env.PATH, dir)
  assert.equal(env.USERPROFILE, dir)
  for (const key of [
    'OPENAI_API_KEY',
    'GEMINI_API_KEY',
    'NODE_OPTIONS',
    'PYTHONPATH',
    'LD_PRELOAD',
    'ELECTRON_RUN_AS_NODE'
  ]) {
    assert.equal(env[key], undefined)
  }
})
