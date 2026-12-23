import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readlink, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { atHome, typed } from '../src/agents/codex.ts'
import {
  createAgentSession,
  UsageLimit,
  type AgentEvents,
  type AgentOptions,
  type AgentStep
} from '../src/agents/session.ts'

const unix = { skip: process.platform === 'win32' }
const resetsAt = 2_000_000_000

// A stand-in for `codex app-server` that plays one scenario per prompt, so the transport is
// exercised over real pipes.
const cli = String.raw`
const assert = require('node:assert/strict')
assert.deepEqual(process.argv.slice(2), ['app-server'])
assert(!process.env.AIBO_DESKTOP_TOKEN && !process.env.DATABASE_URL)
const send = data => process.stdout.write(JSON.stringify(data) + '\n')
const tell = (method, params) => send({method, params:{threadId:'th', turnId:turn, ...params}})
const item = (value, over) => tell(over ? 'item/completed' : 'item/started', {item:value})
const say = (text, id = 'm' + ++items, phase = 'final_answer') => {
  item({type:'agentMessage', id, text:'', phase})
  tell('item/agentMessage/delta', {itemId:id, delta:text})
  item({type:'agentMessage', id, text, phase}, true)
}
const total = {inputTokens:0, cachedInputTokens:0, outputTokens:0, reasoningOutputTokens:0, totalTokens:0}
const over = new Set()
function end(status = 'completed', error) {
  if (over.has(turn)) return
  over.add(turn)
  total.inputTokens += 100; total.cachedInputTokens += 40; total.outputTokens += 10
  total.reasoningOutputTokens += 2; total.totalTokens += 110
  tell('thread/tokenUsage/updated', {tokenUsage:{total, last:total}})
  send({method:'turn/completed', params:{threadId:'th', turn:{id:turn, status, error}}})
}
const failed = codexErrorInfo => end('failed', {message:'SENSITIVE', codexErrorInfo})
let count = 0, items = 0, turn, model, answered, ready = false
const ask = (method, params) => new Promise(resolve => {
  answered = resolve
  send({id:'a1', method, params:{threadId:'th', turnId:turn, ...params}})
})
async function command(line, actions, asks = true) {
  const value = {type:'commandExecution', id:'c' + ++items, command:"/usr/bin/zsh -lc '" + line + "'", commandActions:actions}
  item({...value, status:'inProgress'})
  const decision = asks ? (await ask('item/commandExecution/requestApproval', {itemId:value.id, command:value.command})).decision : 'accept'
  item({...value, status: decision === 'accept' ? 'completed' : 'declined'}, true)
  return decision
}
const scenes = {
  hold: () => say('듣고 있어요'),
  late: () => {},
  push: async () => { say('[' + await command('git push', [{type:'unknown', command:'git push'}]) + ']'); end() },
  look: async () => { await command('cat notes.md', [{type:'read', command:'cat notes.md', path:'/w/notes.md'}]); end() },
  unasked: () => command('git push', [{type:'unknown', command:'git push'}], false),
  async broken() {
    const value = {type:'commandExecution', id:'c' + ++items, command:"/usr/bin/zsh -lc 'git push'", commandActions:[]}
    item({...value, status:'inProgress'})
    item({...value, status:'failed', exitCode:1}, true)
  },
  belated() {
    const mine = turn
    turn = 'u' + (count - 1)
    say('지난 답이에요.')
    send({method:'turn/completed', params:{threadId:'th', turn:{id:turn, status:'interrupted'}}})
    turn = mine
    say('이번 답이에요.')
    end()
  },
  async change() {
    const value = {type:'fileChange', id:'f1', changes:[
      {path:'/w/new.ts', kind:{type:'add'}, diff:'one\ntwo\n'},
      {path:'/w/old.ts', kind:{type:'update'}, diff:'--- a/old.ts\n+++ b/old.ts\n@@ -1,2 +1,2 @@\n kept\n-gone\n+came\n+more\n'}]}
    item({...value, status:'inProgress'})
    const {decision} = await ask('item/fileChange/requestApproval', {itemId:'f1'})
    item({...value, status: decision === 'accept' ? 'completed' : 'declined'}, true)
    end()
  },
  web() {
    item({type:'webSearch', id:'w1', query:'', action:null})
    item({type:'webSearch', id:'w1', query:'aibo', action:{type:'search', query:'aibo'}}, true)
    item({type:'webSearch', id:'w2', query:'', action:null})
    item({type:'webSearch', id:'w2', query:'', action:{type:'openPage', url:'https://one.example/a'}}, true)
    end()
  },
  limit() {
    const window = (usedPercent, later) => ({usedPercent, windowDurationMins:300, resetsAt:${resetsAt} + later})
    send({method:'account/rateLimits/updated', params:{rateLimits:{primary:window(100, 0), secondary:window(40, 9999)}}})
    failed('usageLimitExceeded')
  },
  refuse: () => failed('cyberPolicy'),
  overloaded: () => failed({serverOverloaded:{}}),
  crash: () => process.exit(1),
  remarks() { say('잠시만요.', 'm1', 'commentary'); say('답이에요.'); end() }
}
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {id, method, params, result} = JSON.parse(line)
  const ok = result => send({id, result})
  if (!method) return answered(result)
  if (method === 'initialize') return ok({})
  if (method === 'initialized') return void (ready = true)
  assert(ready)
  if (method === 'account/read') return ok({account: process.env.SCENARIO === 'login' ? null : {}, requiresOpenaiAuth:true})
  if (method === 'thread/start') {
    model = params.model
    const answers = params.sandbox === 'read-only'
    assert.equal(params.approvalPolicy, 'untrusted')
    assert.equal(params.config.projects[params.cwd].trust_level, 'untrusted')
    assert.equal(params.config.web_search, answers ? 'disabled' : 'live')
    if (!answers) {
      assert.equal(params.developerInstructions, 'rules')
      assert.equal(params.config.mcp_servers.aibo.http_headers.authorization, 'Bearer secret')
    }
    return ok({thread:{id:'th'}})
  }
  assert.equal(params.threadId, 'th')
  if (method === 'turn/interrupt') {
    assert.equal(params.turnId, turn)
    ok({})
    return end('interrupted')
  }
  assert.equal(method, 'turn/start')
  turn = 'u' + ++count
  const [first, ...rest] = params.input
  const begin = () => {
    ok({turn:{id:turn, status:'inProgress'}})
    send({method:'turn/started', params:{threadId:'th', turn:{id:turn}}})
  }
  // It takes a while until it says which turn this is.
  if (first.text === 'late') return setTimeout(begin, 200)
  begin()
  if (model === 'absent') return failed('modelNotFound')
  if (scenes[first.text]) return scenes[first.text]()
  if (rest.length) say(rest.map(part => part.type === 'image' ? part.url.slice(0, 22) : part.text).join(' '))
  else say(process.pid + ':' + count)
  end()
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
const done = (steps: AgentStep[]) => steps.filter((step) => step.done)

test('a conversation with Codex', unix, async (t) => {
  const previous = process.env
  const root = await mkdtemp(join(tmpdir(), 'aibo-codex-test-'))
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
  await writeFile(join(root, 'codex'), '#!' + process.execPath + '\n' + cli, { mode: 0o700 })
  function start(more: Partial<AgentOptions> = {}, scenario = '') {
    process.env.SCENARIO = scenario
    const session = createAgentSession({
      agent: 'codex',
      host: 'local',
      model: '',
      data: root,
      folder: root,
      tools: { url: 'http://127.0.0.1/x', token: 'secret' },
      instructions: 'rules',
      ...more
    })
    sessions.push(session)
    return session
  }

  await t.test('keeps one process across turns and counts each of them alone', async () => {
    const session = start()
    const one = listen(),
      two = listen()
    assert.equal(await session.prompt('첫 부탁', one.events), 'done')
    const cost = {
      inputTokens: 60,
      cachedReadTokens: 40,
      outputTokens: 10,
      thoughtTokens: 2,
      totalTokens: 110
    }
    assert.deepEqual(session.usage, cost)
    assert.equal(await session.prompt('다음 부탁', two.events), 'done')
    assert.deepEqual(session.usage, cost)
    const [pid, first] = one.heard.text.trim().split(':')
    assert.deepEqual([first, two.heard.text.trim()], ['1', pid + ':2'])
    assert.equal(await readlink(join(root, 'agents/codex/auth.json')), join(root, '.codex/auth.json'))
  })
  await t.test('lets files be changed and counts their lines', async () => {
    const { heard, events } = listen()
    await start().prompt('change', events)
    assert.deepEqual(heard.asked, [])
    const [step] = done(heard.steps)
    assert.equal(step.kind, 'edit')
    assert.equal(step.failed, undefined)
    assert.deepEqual(step.changes, [
      { path: '/w/new.ts', added: 2, removed: 0 },
      { path: '/w/old.ts', added: 2, removed: 1 }
    ])
  })
  await t.test('asks before a command and passes a refusal on', async () => {
    for (const allow of [true, false]) {
      const { heard, events } = listen(allow)
      await start().prompt('push', events)
      assert.deepEqual(heard.asked, ['git push'])
      assert.equal(heard.text.trim(), allow ? '[accept]' : '[decline]')
      const [step] = done(heard.steps)
      assert.deepEqual([step.kind, step.command, !step.failed], ['run', 'git push', allow])
    }
  })
  await t.test('stops when a command ran without being asked about', async () => {
    // However it ended.
    for (const scene of ['unasked', 'broken']) {
      const session = start()
      await assert.rejects(session.prompt(scene, listen().events), /agent_unguarded/)
      assert.ok(session.closed)
    }
  })
  await t.test('what still comes of the turn before is not taken for the answer', async () => {
    const session = start()
    await session.prompt('하나', listen().events)
    const { heard, events } = listen()
    assert.equal(await session.prompt('belated', events), 'done')
    assert.equal(heard.text.trim(), '이번 답이에요.')
  })
  await t.test('shows a look into a file as reading', async () => {
    const { heard, events } = listen(true)
    await start().prompt('look', events)
    const [step] = done(heard.steps)
    assert.deepEqual([step.kind, step.path, step.command], ['read', '/w/notes.md', 'cat notes.md'])
  })
  await t.test('tells what it searched and which page it opened', async () => {
    const { heard, events } = listen()
    await start().prompt('web', events)
    assert.deepEqual(
      heard.steps.map((step) => [step.kind, step.query ?? step.url, step.done]),
      [
        ['search', 'aibo', true],
        ['page', 'https://one.example/a', true]
      ]
    )
  })
  await t.test('an interruption ends the turn and the same session answers next', async () => {
    const session = start()
    const { heard, events } = listen()
    const pending = session.prompt('hold', {
      ...events,
      text: (chunk) => (events.text(chunk), session.interrupt())
    })
    assert.equal(await pending, 'cancelled')
    assert.match(heard.text, /^듣고 있어요/)
    const next = listen()
    assert.equal(await session.prompt('다시', next.events), 'done')
    assert.match(next.heard.text, /:2\n$/)
  })
  await t.test('also before it has said which turn it is', async () => {
    const session = start()
    await session.ready()
    const pending = session.prompt('late', listen().events)
    await delay(50)
    session.interrupt()
    assert.equal(await pending, 'cancelled')
    const next = listen()
    assert.equal(await session.prompt('다시', next.events), 'done')
    assert.match(next.heard.text, /:2\n$/)
  })
  await t.test('shows it pictures and names what it cannot see', async () => {
    const { heard, events } = listen()
    await start().prompt('보세요', events, [
      { name: 'a.png', type: 'image/png', data: Buffer.from('png') },
      { name: 'b.pdf', type: 'application/pdf', data: Buffer.from('pdf') }
    ])
    assert.equal(heard.text.trim(), "data:image/png;base64, (material that can't be seen: b.pdf)")
  })
  await t.test('keeps what is said on the way out of the answer to a single question', async () => {
    const talking = listen()
    await start().prompt('remarks', talking.events)
    assert.equal(talking.heard.text, '잠시만요.\n답이에요.\n')
    const asked = listen()
    await start({ answers: true, tools: undefined, instructions: '' }).prompt('remarks', asked.events)
    assert.equal(asked.heard.text, '답이에요.\n')
  })
  await t.test('says until when the allowance is used up', async () => {
    await assert.rejects(start().prompt('limit', listen().events), (error) => {
      assert.ok(error instanceof UsageLimit)
      assert.equal(error.until?.getTime(), resetsAt * 1000)
      return true
    })
  })
  await t.test('says why it could not start or go on', async () => {
    const fails = (session: ReturnType<typeof start>, input: string, why: RegExp) =>
      assert.rejects(session.prompt(input, listen().events), why)
    await fails(start({}, 'login'), 'x', /login_required/)
    await fails(start({ model: 'absent' }), 'x', /unsupported_model/)
    await fails(start(), 'refuse', /agent_refused/)
    await fails(start(), 'overloaded', /agent_unavailable/)
    await fails(start(), 'crash', /agent_unavailable/)
    const closed = start()
    const pending = closed.prompt('hold', listen().events)
    closed.close()
    await assert.rejects(pending, /agent_closed/)
  })
})

test('a command is read as somebody would type it', () => {
  const shell = '/usr/bin/zsh -lc '
  for (const [told, meant] of [
    [shell + "'git remote'", 'git remote'],
    ['/bin/bash -c ls', 'ls'],
    [shell + `"pwd; rg --files -g 'a.md' -g '"'!.git'"'"`, "pwd; rg --files -g 'a.md' -g '!.git'"],
    [shell + String.raw`"echo \"a\" \$HOME \n"`, String.raw`echo "a" $HOME \n`],
    [shell + String.raw`it\'s`, "it's"],
    ['git status', 'git status']
  ])
    assert.equal(typed(told), meant, told)
})

test('in WSL a shell script makes the home of Codex', unix, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aibo-codex-wsl-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const program = join(root, 'codex')
  await writeFile(program, '#!/bin/sh\nprintf "%s\\n" "$CODEX_HOME" "$(umask)" "$(pwd)" "$@"\n', {
    mode: 0o700
  })
  const around = ['--distribution', 'Ubuntu', '--cd', '/home/me/a project', '--exec']
  const [composed, env] = await atHome(root, 'wsl:Ubuntu', {
    file: 'wsl.exe',
    cwd: root,
    args: [...around, program, 'app-server', "it's $HOME"]
  })
  assert.deepEqual(env, {})
  assert.equal(composed.file, 'wsl.exe')
  assert.deepEqual(composed.args.slice(0, around.length), around)
  const [shell, ...args] = composed.args.slice(around.length)
  assert.equal(shell, '/bin/sh')

  const user = join(root, 'user')
  await mkdir(user)
  async function inside(more: Record<string, string> = {}) {
    const { stdout } = await promisify(execFile)(
      '/bin/sh',
      ['-c', 'umask 022; exec "$@"', 'sh', shell, ...args],
      {
        cwd: root,
        env: { HOME: user, PATH: '/usr/bin:/bin', ...more }
      }
    )
    const [own, mask, folder, ...passed] = stdout.trimEnd().split('\n')
    // The narrow mask was for its own folder only, and the rest arrives as it was.
    assert.deepEqual([mask, folder, passed], ['0022', root, ['app-server', "it's $HOME"]])
    return { own, login: await readlink(join(own, 'auth.json')) }
  }
  const first = {
    own: join(user, '.local/share/aibo/codex'),
    // The login file is not there yet. Codex says so itself.
    login: join(user, '.codex/auth.json')
  }
  assert.deepEqual(await inside(), first)
  assert.deepEqual(await inside(), first)
  const moved = { CODEX_HOME: join(root, 'theirs'), XDG_DATA_HOME: join(root, 'data home') }
  assert.deepEqual(await inside(moved), {
    own: join(root, 'data home/aibo/codex'),
    login: join(root, 'theirs/auth.json')
  })
})
