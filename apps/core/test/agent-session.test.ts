import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createAgentSession, type AgentEvents, type AgentStep } from '../src/desktop/agent-session.ts'

// A stand-in for the agent CLI. It checks the handshake and plays one scenario
// per prompt, so the transport is exercised over real pipes.
const cli = String.raw`
const assert = require('node:assert/strict')
assert.deepEqual(process.argv.slice(2, 6), ['acp', '--stdio', '--include-default-customizations=false', '--disable-telemetry'])
assert.equal(process.argv[6], '--add-dir')
assert(!process.env.AIBO_DESKTOP_TOKEN && !process.env.DATABASE_URL)
const steps = ['initialize', 'auth/status', 'session/new', 'session/set_model', 'session/set_mode']
const send = data => process.stdout.write(JSON.stringify({jsonrpc:'2.0', ...data}) + '\n')
const update = u => send({method:'session/update', params:{sessionId:'s', update:u}})
const say = text => update({sessionUpdate:'agent_message_chunk', content:{type:'text', text}})
let count = 0, held
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {id, method, params, result} = JSON.parse(line)
  const ok = result => send({id, result})
  if (!method) {
    update({sessionUpdate:'tool_call_update', toolCallId:'c1', name:'run_command', kind:'execute', title:'git push', status:'completed'})
    say('[' + result.outcome.optionId + ']')
    return send({id:held, result:{stopReason:'end_turn'}})
  }
  if (method === 'session/cancel') return send({id:held, result:{stopReason:'cancelled'}})
  assert.equal(method, steps.shift() ?? 'session/prompt')
  if (method === 'initialize') return ok({protocolVersion:1, agentCapabilities:{auth:{status:true}}})
  if (method === 'auth/status') return ok({state:process.env.SCENARIO === 'login' ? 'unauthenticated' : 'authenticated'})
  if (method === 'session/new') {
    assert.equal(params.mcpServers[0].headers[0].value, 'Bearer secret')
    assert.equal(params._meta.antigravity.systemPrompt.append, 'rules')
    return ok({sessionId:'s', models:{availableModels:[{modelId:'fixture'}]}})
  }
  if (method === 'session/set_mode') assert.equal(params.modeId, 'auto')
  if (method !== 'session/prompt') return ok({})
  count++
  const text = params.prompt[0].text
  if (text === 'crash') process.exit(1)
  if (text === 'refuse') return ok({stopReason:'refusal'})
  held = id
  if (text === 'hold') return say('듣고 있어요')
  const call = {toolCallId:'c1', name:'run_command', kind:'execute', title:'git push', args:{CommandLine:'git push'}}
  if (text === 'unasked') {
    update({sessionUpdate:'tool_call', status:'in_progress', ...call})
    return update({sessionUpdate:'tool_call_update', status:'completed', ...call})
  }
  if (text === 'push') {
    update({sessionUpdate:'tool_call', status:'in_progress', ...call})
    return send({id:'p1', method:'session/request_permission', params:{sessionId:'s', toolCall:call, options:[
      {optionId:'allow', kind:'allow_once'}, {optionId:'deny', kind:'reject_once'}]}})
  }
  update({sessionUpdate:'tool_call_update', toolCallId:'e1', name:'write_file', kind:'edit', title:'File a', status:'completed',
    content:[{type:'diff', path:'/w/a.ts', oldText:'a', newText:'b'}]})
  say(process.pid + ':' + count)
  ok({stopReason:'end_turn'})
})
`
function listen(allow = false) {
  const heard = { text: '', steps: [] as AgentStep[], asked: [] as (string | undefined)[] }
  const events: AgentEvents = {
    text: (chunk) => void (heard.text += chunk),
    step: (step) => void heard.steps.push(step),
    permission: async ({ command }) => {
      heard.asked.push(command)
      return allow
    }
  }
  return { heard, events }
}

test('agent session', { skip: process.platform === 'win32' }, async (t) => {
  const previous = process.env
  const root = await mkdtemp(join(tmpdir(), 'aibo-session-test-'))
  const home = previous.HOME
  previous.HOME = root
  process.env = {
    HOME: root,
    PATH: root,
    TMPDIR: root,
    AIBO_DESKTOP_TOKEN: 'fake',
    DATABASE_URL: 'fake'
  }
  const sessions: ReturnType<typeof createAgentSession>[] = []
  t.after(async () => {
    for (const session of sessions) session.close()
    process.env = previous
    if (home === undefined) delete previous.HOME
    else previous.HOME = home
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  await writeFile(join(root, 'agy'), '#!' + process.execPath + '\n' + cli, { mode: 0o700 })
  function start(scenario = '', model = 'fixture') {
    process.env.SCENARIO = scenario
    const session = createAgentSession({
      host: 'local',
      model,
      folder: root,
      guard: root,
      tools: { url: 'http://127.0.0.1/x', token: 'secret' },
      instructions: 'rules'
    })
    sessions.push(session)
    return session
  }

  await t.test('keeps one process across turns and reports what it changed', async () => {
    const session = start()
    const one = listen(),
      two = listen()
    assert.equal(await session.prompt('첫 부탁', one.events), 'done')
    assert.equal(await session.prompt('다음 부탁', two.events), 'done')
    const [pid, first] = one.heard.text.split(':')
    assert.deepEqual([first, two.heard.text], ['1', pid + ':2'])
    assert.deepEqual(one.heard.steps[0].changes, [{ path: '/w/a.ts', before: 'a', after: 'b' }])
  })
  await t.test('an interruption ends the turn and the same session answers next', async () => {
    const session = start()
    const { heard, events } = listen()
    const pending = session.prompt('hold', {
      ...events,
      text: (c) => (events.text(c), session.interrupt())
    })
    assert.equal(await pending, 'cancelled')
    assert.equal(heard.text, '듣고 있어요')
    const next = listen()
    assert.equal(await session.prompt('다시', next.events), 'done')
    assert.match(next.heard.text, /:2$/)
  })
  await t.test('only the user decides a permission', async () => {
    for (const allow of [true, false]) {
      const session = start()
      const { heard, events } = listen(allow)
      await session.prompt('push', events)
      assert.deepEqual(heard.asked, ['git push'])
      assert.equal(heard.text, allow ? '[allow]' : '[deny]')
    }
  })
  await t.test('stops when a command ran without being asked about', async () => {
    const session = start()
    await assert.rejects(session.prompt('unasked', listen().events), /agent_unguarded/)
    assert.ok(session.closed)
  })
  await t.test('says why it could not start or go on', async () => {
    await assert.rejects(start('login').prompt('x', listen().events), /login_required/)
    await assert.rejects(start('', 'absent').prompt('x', listen().events), /unsupported_model/)
    await assert.rejects(start().prompt('crash', listen().events), /agent_unavailable/)
    await assert.rejects(start().prompt('refuse', listen().events), /agent_refused/)
    const closed = start()
    const pending = closed.prompt('hold', listen().events)
    closed.close()
    await assert.rejects(pending, /agent_closed/)
    await assert.rejects(closed.prompt('x', listen().events), /agent_closed/)
  })
})
