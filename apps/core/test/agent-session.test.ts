import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  createAgentSession,
  UsageLimit,
  type AgentEvents,
  type AgentStep
} from '../src/agents/session.ts'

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
    if (id === 'p2') return send({id:held, result:{stopReason:'end_turn'}})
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
  const notice = '⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h50m15s.'
  // Told by the program itself, a turn has no price. Said by the model, it has one.
  if (text === 'quota') { say(notice); return ok({stopReason:'end_turn'}) }
  if (text === 'quoted') { say(notice); return ok({stopReason:'end_turn', usage:{inputTokens:12}}) }
  if (text === 'count') return ok({stopReason:'end_turn', usage:{inputTokens:12, outputTokens:3, cachedReadTokens:8, thoughtTokens:1, totalTokens:16}})
  if (text === 'past the end') {
    // Now and then a model writes on as if it were the program, and what follows is nothing it says.
    for (const piece of ['다 됐어요', '.\n</USER', '_REQUEST>\n<ADDITIONAL', '_METADATA>\nThe current local time is: 2026-12-25T06:0', '9:15+09:00.\n</ADDITIONAL_METADATA>', '\nWait, I began']) say(piece)
    update({sessionUpdate:'tool_call_update', toolCallId:'r1', name:'view_file', kind:'read', title:'File b', status:'completed'})
    for (const piece of ['a <', 'b> c', '</USER_REQUEST> 는', ' 표시예요 <']) say(piece)
    return ok({stopReason:'end_turn'})
  }
  held = id
  if (text.startsWith('{')) return send({id:'p2', method:'session/request_permission', params:{sessionId:'s', toolCall:{toolCallId:'m1', kind:'other', ...JSON.parse(text)}, options:[
    {optionId:'allow', kind:'allow_once'}, {optionId:'deny', kind:'reject_once'}]}})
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
      agent: 'agy',
      host: 'local',
      model,
      data: root,
      folder: root,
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
    assert.deepEqual(one.heard.steps[0].changes, [{ path: '/w/a.ts', added: 1, removed: 1 }])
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
  await t.test('says that it has not heard what is called off before it began', async () => {
    const session = start()
    const pending = session.prompt('hold', listen().events)
    session.interrupt()
    assert.equal(await pending, 'unsent')
    const { heard, events } = listen()
    assert.equal(await session.prompt('다시', events), 'done')
    assert.match(heard.text, /:1$/)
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
  await t.test('says which tool a permission is for, and whose it is', async () => {
    const through = (ServerName: string) => ({
      name: 'call_mcp_tool',
      args: { ServerName, ToolName: 'find', Arguments: {} }
    })
    const calls: [object, object | undefined][] = [
      [
        { name: 'mcp_aibo_find', args: {} },
        { server: 'aibo', name: 'find' }
      ],
      [
        { name: 'mcp_aibo_write_issues', args: {} },
        { server: 'aibo', name: 'write_issues' }
      ],
      // The same server, under another name because its own was taken.
      [
        { name: 'mcp_aibo_1a2b3c4d_find', args: {} },
        { server: 'aibo', name: 'find' }
      ],
      [through('aibo'), { server: 'aibo', name: 'find' }],
      [through('aibo_1a2b3c4d'), { server: 'aibo', name: 'find' }],
      [
        { name: 'mcp_mail_send', args: {} },
        { server: 'mail', name: 'send' }
      ],
      [through('aibo_mail'), { server: 'aibo_mail', name: 'find' }],
      [{ name: 'run_command', args: { CommandLine: 'ls' } }, undefined]
    ]
    const session = start()
    for (const [call, expected] of calls) {
      const tools: unknown[] = []
      await session.prompt(JSON.stringify(call), {
        ...listen().events,
        permission: async ({ tool }) => (tools.push(tool), true)
      })
      assert.deepEqual(tools, [expected], JSON.stringify(call))
    }
  })
  await t.test('keeps what the last turn cost', async () => {
    const session = start()
    await session.prompt('부탁', listen().events)
    assert.equal(session.usage, undefined)
    const cost = {
      inputTokens: 12,
      outputTokens: 3,
      cachedReadTokens: 8,
      thoughtTokens: 1,
      totalTokens: 16
    }
    await session.prompt('count', listen().events)
    assert.deepEqual(session.usage, cost)
    // A turn that says nothing of it leaves the last one standing.
    await session.prompt('부탁', listen().events)
    assert.deepEqual(session.usage, cost)
  })
  await t.test('stops when a command ran without being asked about', async () => {
    const session = start()
    await assert.rejects(session.prompt('unasked', listen().events), /agent_unguarded/)
    assert.ok(session.closed)
  })
  await t.test('tells a used-up allowance apart from the same words said by the model', async () => {
    const { heard, events } = listen()
    const before = Date.now()
    await assert.rejects(start().prompt('quota', events), (error) => {
      assert.ok(error instanceof UsageLimit)
      const wait = error.until!.getTime() - before
      assert.ok(wait >= 10_215_000 && wait < 10_225_000, String(wait))
      return true
    })
    assert.equal(heard.text, '')
    const quoted = listen()
    assert.equal(await start().prompt('quoted', quoted.events), 'done')
    assert.match(quoted.heard.text, /^⚠ Individual quota reached/)
  })
  await t.test('what a model writes past its answer is said by nobody', async () => {
    const { heard, events } = listen()
    assert.equal(await start().prompt('past the end', events), 'done')
    // After its next step it is heard again, and what only looks like that stays as it is.
    assert.equal(heard.text, '다 됐어요.\na <b> c</USER_REQUEST> 는 표시예요 <')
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
