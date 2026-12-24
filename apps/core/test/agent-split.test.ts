import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { createAgentSession, type AgentEvents, type AgentSession } from '../src/agents/session.ts'

// A conversation with the agent of a PC that splits off a second one, on the same program.
const cli = `
const wire = require(${JSON.stringify(join(import.meta.dirname, 'stand-in-agy.cjs'))})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
wire.serve(async (turn) => {
  const [what, ...rest] = turn.text.split(' ')
  const stopped = async () => { while (!turn.stopped) await sleep(10) }
  if (what === 'who') {
    const { history, model, mode, rules, sessionId } = turn
    return wire.say(JSON.stringify({ pid: process.pid, sessionId, history, model, mode, rules, open: wire.open() }))
  }
  if (what === 'hold') { wire.say('…'); return stopped() }
  if (what === 'chatter') {
    while (!turn.stopped) { wire.say('.'); await sleep(20) }
    return
  }
  if (what === 'call') {
    const headers = { authorization: turn.tools.authorization }
    const reply = await fetch(turn.tools.url, { method: 'POST', headers })
    return wire.say(await reply.text())
  }
  if (what === 'ask') return wire.say(await wire.permit(rest.join(' ')))
  if (what === 'helper') return wire.say(await wire.permit(rest.join(' '), 'somebody else'))
  if (what === 'unasked') {
    wire.update({ sessionUpdate: 'tool_call_update', toolCallId: 'u', name: 'run_command', kind: 'execute', status: 'completed' })
    return stopped()
  }
  if (what === 'crash') process.exit(1)
  wire.say('네.')
})
`

type Heard = { text: string; asked: (string | undefined)[] }
/** Says something and keeps what comes back. `first` settles with the first word of it. */
function say(session: AgentSession, input: string, allow = false) {
  const heard: Heard = { text: '', asked: [] }
  let spoke!: () => void
  const first = new Promise<void>((resolve) => (spoke = resolve))
  const events: AgentEvents = {
    text: (chunk) => {
      heard.text += chunk
      spoke()
    },
    step() {},
    permission: async ({ command }) => {
      heard.asked.push(command)
      return allow
    }
  }
  const ended = session.prompt(input, events)
  return { heard, first, ended, events }
}
async function who(session: AgentSession) {
  const turn = say(session, 'who')
  await turn.ended
  return JSON.parse(turn.heard.text) as {
    pid: number
    sessionId: string
    history: string[]
    model: string
    mode: string
    rules?: string
    open: string[]
  }
}
const running = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
async function until(holds: () => boolean | Promise<boolean>) {
  const end = Date.now() + 10_000
  while (!(await holds())) {
    assert.ok(Date.now() < end, 'it never came to that')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** The door the app lends an agent. It tells who came, and lets one of them wait. */
async function door(t: TestContext) {
  const came: string[] = []
  const held: ServerResponse[] = []
  const server = createServer((request, response) => {
    const token = request.headers.authorization!
    came.push(token)
    if (token === 'Bearer waits') held.push(response)
    else response.end('done for ' + token)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as { port: number }
  return { came, held, at: (token: string) => ({ url: `http://127.0.0.1:${port}/`, token }) }
}

// Where a program was found is remembered, so all tests of this file share one folder with it.
let root = ''
const previous = process.env
const home = previous.HOME
before(async () => {
  root = await mkdtemp(join(tmpdir(), 'aibo-split-test-'))
  await writeFile(join(root, 'agy'), '#!' + process.execPath + '\n' + cli, { mode: 0o700 })
  previous.HOME = root
})
after(async () => {
  if (home === undefined) delete previous.HOME
  else previous.HOME = home
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

async function agy(t: TestContext) {
  process.env = { HOME: root, PATH: root + ':/usr/bin:/bin', TMPDIR: root }
  const sessions: AgentSession[] = []
  t.after(() => {
    for (const session of sessions) session.close()
    process.env = previous
  })
  const lent = await door(t)
  /** A conversation that has begun. */
  async function begin() {
    const session = createAgentSession({
      agent: 'agy',
      host: 'local',
      model: 'gemini-4-neon-high',
      data: root,
      folder: root,
      tools: lent.at('first'),
      instructions: 'rules'
    })
    sessions.push(session)
    await session.ready()
    return session
  }
  function split(session: AgentSession, token = 'second') {
    const other = session.split({ tools: lent.at(token), instructions: 'rules of ' + token })!
    sessions.push(other)
    return other
  }
  return { begin, split, door: lent }
}

const skip = process.platform === 'win32'

test(
  'a split-off conversation knows what was said, and has tools and rules of its own',
  { skip },
  async (t) => {
    const { begin, split, door } = await agy(t)
    const first = await begin()
    await say(first, '지난 이야기').ended
    const other = split(first)
    await say(first, '나중 이야기').ended
    const copy = await who(other)
    assert.deepEqual(copy.history, ['지난 이야기'])
    assert.equal(copy.model, 'gemini-4-neon-high')
    assert.equal(copy.mode, 'auto')
    assert.equal(copy.rules, 'rules of second')
    assert.equal((await who(first)).rules, 'rules')
    assert.equal(copy.pid, (await who(first)).pid)
    const call = say(other, 'call')
    await call.ended
    assert.equal(call.heard.text, 'done for Bearer second')
    assert.deepEqual(door.came, ['Bearer second'])
  }
)

test(
  'it splits off in the middle of a call and answers while the first still waits',
  { skip },
  async (t) => {
    const { begin, split, door } = await agy(t)
    const session = await begin()
    const first = split(session, 'waits')
    await first.ready()
    const waiting = say(first, 'call')
    await until(() => door.held.length === 1)
    const other = split(first)
    assert.deepEqual((await who(other)).history, ['call'])
    const call = say(other, 'call')
    await call.ended
    assert.equal(call.heard.text, 'done for Bearer second')
    assert.ok(first.busy)
    door.held[0].end('at last')
    assert.equal(await waiting.ended, 'done')
    assert.equal(waiting.heard.text, 'at last')
  }
)

test('a stop of one leaves the other at work', { skip }, async (t) => {
  const { begin, split } = await agy(t)
  for (const stopFirst of [true, false]) {
    const first = await begin()
    const other = split(first)
    const one = say(first, 'chatter')
    const two = say(other, 'chatter')
    await Promise.all([one.first, two.first])
    const [stopped, left] = stopFirst ? [first, other] : [other, first]
    const [ending, going] = stopFirst ? [one, two] : [two, one]
    stopped.interrupt()
    assert.equal(await ending.ended, 'cancelled')
    const sofar = going.heard.text.length
    await until(() => going.heard.text.length > sofar + 2)
    assert.ok(left.busy)
    left.interrupt()
    assert.equal(await going.ended, 'cancelled')
  }
})

for (const closed of ['first', 'second'] as const)
  test(
    `the program ends with the last conversation on it, also when the ${closed} is closed before`,
    { skip },
    async (t) => {
      const { begin, split } = await agy(t)
      const first = await begin()
      const other = split(first)
      await other.ready()
      const [gone, left] = closed === 'first' ? [first, other] : [other, first]
      const { sessionId: goneId } = await who(gone)
      const { pid } = await who(left)
      gone.close()
      await until(async () => !(await who(left)).open.includes(goneId))
      assert.ok(running(pid))
      left.close()
      await until(() => !running(pid))
    }
  )

test('closing the first before the second is open keeps the program for it', { skip }, async (t) => {
  const { begin, split } = await agy(t)
  const first = await begin()
  const other = split(first)
  first.close()
  await other.ready()
  assert.deepEqual((await who(other)).history, [])
})

test('a conversation closed while it is split off leaves nothing open', { skip }, async (t) => {
  const { begin, split } = await agy(t)
  const first = await begin()
  const other = split(first)
  other.close()
  await assert.rejects(other.ready(), /agent_closed/)
  await until(async () => (await who(first)).open.join() === 's')
})

test('one that is closed while the agent has not answered yet says so', { skip }, async (t) => {
  const { begin, split } = await agy(t)
  process.env.FIXTURE_FORK = 'silent'
  const first = await begin()
  const other = split(first)
  const ready = other.ready()
  other.close()
  await assert.rejects(ready, /agent_closed/)
  assert.equal((await who(first)).open.join(), 's')
})

test('a split-off conversation can be split again', { skip }, async (t) => {
  const { begin, split } = await agy(t)
  const first = await begin()
  await say(first, '하나').ended
  const second = split(first)
  await say(second, '둘').ended
  const third = split(second, 'third')
  first.close()
  second.close()
  assert.deepEqual((await who(third)).history, ['하나', '둘'])
  const call = say(third, 'call')
  await call.ended
  assert.equal(call.heard.text, 'done for Bearer third')
})

test('a silent conversation ends while the other one talks on', { skip }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const wait = () => new Promise((resolve) => setImmediate(resolve))
  const { begin, split } = await agy(t)
  for (const silentFirst of [true, false]) {
    const first = await begin()
    const other = split(first)
    await other.ready()
    const [silent, talking] = silentFirst ? [first, other] : [other, first]
    const quiet = say(silent, 'hold')
    const chatter = say(talking, 'chatter')
    await Promise.all([quiet.first, chatter.first])
    let failed: Error | undefined
    quiet.ended.catch((error) => (failed = error))
    for (let i = 0; i < 2; i++) {
      t.mock.timers.tick(100_000)
      const sofar = chatter.heard.text.length
      while (chatter.heard.text.length === sofar) await wait()
    }
    assert.equal(failed?.message, 'agent_timeout')
    assert.ok(silent.closed)
    assert.ok(!talking.closed && talking.busy)
    talking.interrupt()
    assert.equal(await chatter.ended, 'cancelled')
  }
})

test(
  'a command of a split-off conversation is asked about there and nowhere else',
  { skip },
  async (t) => {
    const { begin, split } = await agy(t)
    const first = await begin()
    const other = split(first)
    const one = say(first, 'ask git push', false)
    const two = say(other, 'ask git pull', true)
    await Promise.all([one.ended, two.ended])
    assert.deepEqual([one.heard.asked, one.heard.text], [['git push'], 'deny'])
    assert.deepEqual([two.heard.asked, two.heard.text], [['git pull'], 'allow'])
  }
)

test('a command that ran unasked ends the conversation it ran in', { skip }, async (t) => {
  const { begin, split } = await agy(t)
  const first = await begin()
  const other = split(first)
  const { sessionId } = await who(other)
  await assert.rejects(say(other, 'unasked').ended, /agent_unguarded/)
  assert.ok(other.closed)
  await assert.rejects(say(other, 'who').ended, /agent_closed/)
  await until(async () => !(await who(first)).open.includes(sessionId))
})

test('when the program dies every conversation on it ends', { skip }, async (t) => {
  const { begin, split } = await agy(t)
  const first = await begin()
  const other = split(first)
  await other.ready()
  const held = say(other, 'hold')
  await held.first
  await Promise.all([
    assert.rejects(say(first, 'crash').ended, /agent_unavailable/),
    assert.rejects(held.ended, /agent_unavailable/)
  ])
  assert.ok(first.closed && other.closed)
})

test(
  'when the agent will not split, the new conversation fails and the first goes on',
  { skip },
  async (t) => {
    const { begin, split } = await agy(t)
    process.env.FIXTURE_FORK = 'refused'
    const first = await begin()
    const other = split(first)
    const asked = say(other, 'who')
    await assert.rejects(other.ready(), /agent_rejected/)
    await assert.rejects(asked.ended, /agent_rejected/)
    assert.ok(other.closed)
    assert.equal((await who(first)).open.join(), 's')
  }
)

test('nothing splits off before a conversation has begun or after it is over', { skip }, async (t) => {
  const { begin } = await agy(t)
  const session = await begin()
  const fresh = createAgentSession({
    agent: 'agy',
    host: 'local',
    model: 'gemini-4-neon-high',
    data: '',
    folder: '',
    instructions: ''
  })
  assert.equal(fresh.split({ instructions: '' }), undefined)
  session.close()
  assert.equal(session.split({ instructions: '' }), undefined)
})

test(
  'a helper with a name of its own asks the one conversation there is, and nobody when it could be either',
  { skip },
  async (t) => {
    const { begin, split } = await agy(t)
    const first = await begin()
    const alone = say(first, 'helper git push', true)
    await alone.ended
    assert.deepEqual([alone.heard.asked, alone.heard.text], [['git push'], 'allow'])
    const other = split(first)
    await other.ready()
    const both = say(first, 'helper git push', true)
    await both.ended
    assert.deepEqual([both.heard.asked, both.heard.text], [[], 'deny'])
  }
)
