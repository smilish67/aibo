import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import {
  createAgentSession,
  UsageLimit,
  type AgentSession,
  type AgentStep,
  type AgentUsage
} from '../src/agents/session.ts'
import { longest } from '../src/agents/endpoint.ts'
import { delta, event, standIn, usage, type Asked, type Message } from './stand-in-endpoint.ts'

type Call = { name: string; arguments: any }
/** The door the app lends an agent, with tools that only say what reached them. */
async function door(t: TestContext, reply: (call: Call) => string | Promise<string> = () => 'done') {
  const calls: Call[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    assert.equal(request.headers.authorization, 'Bearer secret-token')
    const { method, params } = JSON.parse(Buffer.concat(chunks).toString())
    let result: object = {
      tools: [{ name: 'look', description: 'Looks.', inputSchema: { type: 'object' } }]
    }
    if (method === 'tools/call') {
      calls.push(params)
      result = { content: [{ type: 'text', text: await reply(params) }] }
    }
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as { port: number }
  return { calls, tools: { url: `http://127.0.0.1:${port}/`, token: 'secret-token' } }
}

function session(t: TestContext, tools?: { url: string; token: string }) {
  const made = createAgentSession({
    agent: 'endpoint',
    host: '',
    model: '',
    data: '',
    folder: '',
    instructions: 'You are Aibo.',
    tools
  })
  t.after(made.close)
  return made
}
async function say(agent: AgentSession, text: string) {
  const said: string[] = []
  const steps: AgentStep[] = []
  const ended = await agent.prompt(text, {
    text: (chunk) => said.push(chunk),
    step: (step) => steps.push(step),
    permission: async () => false
  })
  return { ended, said: said.join(''), chunks: said, steps }
}
const look = (args: object | string = {}, id?: string) => ({ name: 'look', args, id })
const tooled = (messages: Message[]) => messages.filter((message) => message.role === 'tool')

/** Every call of the conversation has its answer right behind it. */
function whole(messages: Message[]) {
  messages.forEach((message, i) => {
    const ids = message.tool_calls?.map((call) => call.id) ?? []
    assert.deepEqual(
      messages.slice(i + 1, i + 1 + ids.length).map((m) => m.tool_call_id),
      ids
    )
  })
}

for (const stream of [true, false])
  test(`it calls until there is an answer, ${stream ? 'streamed' : 'as one object'}`, async (t) => {
    const { calls, tools } = await door(t)
    const { asked, key } = await standIn(t, { stream })
    const agent = session(t, tools)
    const turn = await say(
      agent,
      JSON.stringify([
        ['say', '볼게요. '],
        ['look', { a: 1 }],
        ['say', '끝났어요.']
      ])
    )
    assert.equal(turn.ended, 'done')
    assert.match(turn.said, /^볼게요\. .*\n끝났어요\.$/s)
    assert.equal(turn.chunks.length > 2, stream)
    assert.deepEqual(calls, [{ name: 'look', arguments: { a: 1 } }])
    assert.deepEqual(
      turn.steps.map((step) => [step.kind, step.label, step.done]),
      [
        ['tool', 'look', false],
        ['tool', 'look', true]
      ]
    )
    assert.equal(turn.steps[0].id, turn.steps[1].id)
    assert.equal(asked.length, 2)
    assert.equal(asked[0].authorization, 'Bearer ' + key)
    assert.equal(asked[0].model, 'stand-in')
    assert.equal(asked[0].stream, true)
    assert.deepEqual(
      asked[0].tools?.map((tool) => tool.function.name),
      ['look']
    )
    assert.deepEqual(
      asked[1].messages.map((message) => message.role),
      ['system', 'user', 'assistant', 'tool']
    )
    whole(asked[1].messages)
    assert.equal(agent.usage?.inputTokens, 2 * usage.prompt_tokens)
    assert.equal(agent.usage?.totalTokens, 2 * usage.total_tokens)
    await say(agent, '다시')
    assert.equal(asked[2].messages.length, 6)
  })

for (const stream of [true, false])
  test(`several calls at once, also without ids, ${stream ? 'streamed' : 'as one object'}`, async (t) => {
    const { calls, tools } = await door(t)
    const { asked } = await standIn(t, {
      stream,
      answer: ({ messages }) =>
        tooled(messages).length
          ? { text: '했어요.' }
          : { calls: [look({ first: 1 }, ''), look({ second: 2 }, ''), look('{"broken', 'c3')] }
    })
    await say(session(t, tools), '해 줘')
    assert.deepEqual(
      calls.map((call) => call.arguments),
      [{ first: 1 }, { second: 2 }]
    )
    const { messages } = asked[1]
    whole(messages)
    assert.equal(new Set(messages[2].tool_calls!.map((call) => call.id)).size, 3)
    assert.match(tooled(messages)[2].content!, /Nothing was done.*not valid JSON/)
    assert.equal(messages[2].tool_calls![2].function.arguments, '{}')
  })

test('arguments in many pieces and calls without a number', async (t) => {
  const { calls, tools } = await door(t)
  await standIn(t, {
    answer({ messages }, response) {
      if (tooled(messages).length) return { text: '했어요.' }
      const piece = (part: object) => response.write(delta({ tool_calls: [part] }))
      piece({ id: 'a', function: { name: 'look', arguments: '{"w' } })
      piece({ function: { arguments: 'ord":"' } })
      piece({ function: { arguments: 'x"}' } })
      piece({ id: 'b', function: { name: 'look', arguments: '{}' } })
      response.end(delta({}, 'tool_calls'))
    }
  })
  await say(session(t, tools), '해 줘')
  assert.deepEqual(
    calls.map((call) => call.arguments),
    [{ word: 'x' }, {}]
  )
})

test('without tools it only answers', async (t) => {
  const { asked } = await standIn(t)
  assert.equal((await say(session(t), '안녕')).said, '네.')
  assert.equal(asked[0].tools, undefined)
})

test('stopping it keeps what was said and leaves no call open', async (t) => {
  let started!: () => void
  const waiting = () => new Promise<void>((resolve) => (started = resolve))
  const { tools } = await door(t, () => {
    started()
    return new Promise<string>(() => {})
  })
  let hang = true
  const { asked } = await standIn(t, {
    answer({ messages }, response: ServerResponse) {
      const input = messages.at(-1)!.content
      if (input === 'talk' && hang) {
        response.write(delta({ content: '절반만' }))
        return
      }
      if (input === 'work') return { calls: [look(), look()] }
      return { text: '네.' }
    }
  })
  const agent = session(t, tools)

  let heard!: () => void
  const first = new Promise<void>((resolve) => (heard = resolve))
  const talking = agent.prompt('talk', { text: heard, step() {}, permission: async () => false })
  await first
  agent.interrupt()
  assert.equal(await talking, 'cancelled')
  hang = false

  const called = waiting()
  const working = say(agent, 'work')
  await called
  agent.interrupt()
  assert.equal((await working).ended, 'cancelled')

  assert.equal((await say(agent, 'again')).said, '네.')
  const { messages } = asked.at(-1)!
  assert.equal(messages[2].content, '절반만')
  whole(messages)
  assert.equal(tooled(messages).length, 2)
  assert.match(tooled(messages)[0].content!, /Stopped before an answer came/)
})

const answersOf = (asked: Asked) => tooled(asked.messages).map((message) => message.content!.length)

test('a long conversation loses old answers of tools, never what was said', async (t) => {
  const size = longest / 8
  const { tools } = await door(t, () => 'x'.repeat(size))
  const { asked } = await standIn(t)
  const agent = session(t, tools)
  const words = '기억해 줘 ' + 'y'.repeat(100)
  for (let i = 0; i < 12; i++)
    await say(
      agent,
      JSON.stringify([
        ['say', words],
        ['quiet', ['look', { i }]]
      ])
    )
  const { messages } = asked.at(-1)!
  assert.ok(JSON.stringify(messages).length < longest * 1.2)
  assert.equal(messages[0].content, 'You are Aibo.')
  assert.equal(messages.filter((m) => m.role === 'user' && m.content!.includes(words)).length, 12)
  assert.match(tooled(messages)[0].content!, /Left out to save room/)
  assert.equal(tooled(messages).at(-1)!.content!.length, size)
  whole(messages)
})

test('when the endpoint finds it too long it is made shorter once and tried again', async (t) => {
  const { tools } = await door(t, () => 'x'.repeat(20_000))
  let refuse = 0
  const { asked } = await standIn(t, {
    answer(body, response) {
      const last = body.messages.at(-1)!
      if (last.content === 'again' && refuse-- > 0) {
        response.writeHead(400)
        response.end(JSON.stringify({ error: { code: 'context_length_exceeded' } }))
        return
      }
      if (last.role === 'user' && last.content !== 'again') return { calls: [look()] }
      return { text: '네.' }
    }
  })
  const agent = session(t, tools)
  await say(agent, 'one')
  await say(agent, 'two')
  refuse = 1
  assert.equal((await say(agent, 'again')).said, '네.')
  const [before, after] = asked.slice(-2).map(answersOf)
  assert.deepEqual(before, [20_000, 20_000])
  assert.ok(after[0] < 100 && after[1] < 4100)
  refuse = 2
  const count = asked.length
  await assert.rejects(say(agent, 'again'), /agent_unavailable/)
  assert.equal(asked.length, count + 2)
})

test('what goes wrong has a name of its own', async (t) => {
  let fail!: (response: ServerResponse) => void
  const { asked, key } = await standIn(t, {
    answer: (_, response) => void fail(response)
  })
  const failing = async (how: typeof fail) => {
    fail = how
    return say(session(t), '안녕').then(
      () => assert.fail('it answered'),
      (error: Error) => error
    )
  }
  const status =
    (code: number, body: object = {}, headers: Record<string, string> = {}) =>
    (response: ServerResponse) =>
      response.writeHead(code, headers).end(JSON.stringify(body))

  const limit = await failing(status(429, {}, { 'retry-after': '120' }))
  assert.ok(limit instanceof UsageLimit)
  assert.ok(Math.abs(limit.until!.getTime() - Date.now() - 120_000) < 5000)
  assert.equal(((await failing(status(429))) as UsageLimit).until, undefined)
  for (const [how, name] of [
    [status(404), 'unsupported_model'],
    [status(400, { error: { message: 'The model `x` does not exist' } }), 'unsupported_model'],
    [(r: ServerResponse) => r.end(delta({}, 'content_filter')), 'agent_refused'],
    [(r: ServerResponse) => r.end(delta({ refusal: 'no' })), 'agent_refused'],
    [status(500, { error: { message: 'key ' + 'leak' } }), 'agent_unavailable'],
    [status(307, {}, { location: '/elsewhere' }), 'agent_unavailable'],
    [(r: ServerResponse) => r.end(' '.repeat(8_000_001)), 'agent_unavailable'],
    [(r: ServerResponse) => r.end(delta({ content: 'broken off' })), 'agent_unavailable'],
    [(r: ServerResponse) => r.end('{"choices":[]}'), 'agent_unavailable']
  ] as const) {
    const error = await failing(how)
    assert.equal(error.message, name)
    assert.ok(!String(error.cause).includes(key))
  }
  // The last two had not said a word yet, so they were asked once more.
  assert.equal(asked.length, 13)
})

test('an answer that breaks off before a word is heard is asked for once more', async (t) => {
  const { tools } = await door(t)
  // This is how an endpoint reports a call whose arguments the model wrote badly.
  const broken = event({ error: { message: 'invalid arguments in call to tool', type: 'api_error' } })
  let bad = 1
  const { asked } = await standIn(t, {
    answer({ messages }, response) {
      if (bad-- > 0) return void response.end(broken)
      return tooled(messages).length ? { text: '봤어요.' } : { calls: [look()] }
    }
  })
  const agent = session(t, tools)
  assert.equal((await say(agent, '봐 줘')).said, '봤어요.')
  assert.equal(asked.length, 3)
  assert.deepEqual(asked[0].messages, asked[1].messages)
  bad = 2
  await assert.rejects(say(agent, '또 봐 줘'), /agent_unavailable/)
  assert.equal(asked.length, 5)
})

test('the key is covered wherever the model repeats it, also in two halves', async (t) => {
  const { calls, tools } = await door(t)
  let secret = ''
  const { key } = await standIn(t, {
    answer({ messages }, response) {
      if (tooled(messages).length) {
        for (const content of ['여기 ', secret.slice(0, 9), secret.slice(9), ' 끝 ', secret.slice(0, 4)])
          response.write(delta({ content }))
        response.write(event({ choices: [], usage }))
        response.end(delta({}, 'stop'))
        return
      }
      return { calls: [look({ text: secret })] }
    }
  })
  secret = key
  const turn = await say(session(t, tools), '키 알려 줘')
  assert.ok(!turn.said.includes(key))
  assert.ok(turn.said.startsWith('여기 ') && turn.said.endsWith(' 끝 dumm'))
  assert.ok(!JSON.stringify(calls).includes(key))
})

test('a model that never stops calling ends with an error', async (t) => {
  const { tools } = await door(t)
  const { asked } = await standIn(t, { answer: () => ({ calls: [look()] }) })
  await assert.rejects(say(session(t, tools), '해 줘'), /too_many_steps/)
  assert.equal(asked.length, 60)
})

/** A conversation that has begun, and what splits off from it. */
async function begun(t: TestContext, tools?: { url: string; token: string }) {
  const agent = session(t, tools)
  await agent.ready()
  return agent
}
function split(t: TestContext, agent: AgentSession, tools?: { url: string; token: string }) {
  const other = agent.split({ tools, instructions: 'You are Aibo at the desk.' })!
  t.after(other.close)
  return other
}
const users = (messages: Message[]) =>
  messages.filter((message) => message.role === 'user').map((message) => message.content)

test('a split-off conversation knows what was said, and answers while the first is in a call', async (t) => {
  let release!: (answer: string) => void
  let called!: () => void
  const calling = new Promise<void>((resolve) => (called = resolve))
  const first = await door(t, () => {
    called()
    return new Promise<string>((resolve) => (release = resolve))
  })
  const second = await door(t, () => 'seen')
  const { asked } = await standIn(t, {
    answer({ messages }) {
      const { content, role } = messages.at(-1)!
      if (content === 'work') return { calls: [look({ by: 'first' }, ''), look({ by: 'first' }, '')] }
      if (role === 'user' && content === 'look') return { calls: [look({ by: 'second' }, '')] }
      return { text: '네.' }
    }
  })
  const agent = await begun(t, first.tools)
  await say(agent, 'remember')
  const working = say(agent, 'work')
  await calling
  const other = split(t, agent, second.tools)
  assert.equal((await say(other, 'look')).said, '네.')
  assert.ok(agent.busy)
  assert.deepEqual(second.calls, [{ name: 'look', arguments: { by: 'second' } }])
  assert.equal(first.calls.length, 1)

  const copy = asked.at(-1)!.messages
  whole(copy)
  assert.deepEqual(users(copy), ['remember', 'work', 'look'])
  assert.deepEqual(
    tooled(copy).map((message) => message.content),
    ['It goes on in this conversation.', 'It goes on in this conversation.', 'seen']
  )
  assert.equal(new Set(tooled(copy).map((message) => message.tool_call_id)).size, 3)

  release('done at last')
  await calling
  while (first.calls.length < 2) await new Promise((resolve) => setImmediate(resolve))
  release('done at last')
  assert.equal((await working).ended, 'done')
  const own = asked.at(-1)!.messages
  assert.deepEqual(users(own), ['remember', 'work'])
  assert.deepEqual(
    tooled(own).map((message) => message.content),
    ['done at last', 'done at last']
  )
  await say(other, 'again')
  assert.deepEqual(users(asked.at(-1)!.messages), ['remember', 'work', 'look', 'again'])
})

test('it splits off with what it has said so far, and a stop of one leaves the other', async (t) => {
  const open: ServerResponse[] = []
  const { asked } = await standIn(t, {
    answer({ messages }, response) {
      if (!messages.at(-1)!.content!.startsWith('talk')) return { text: '네.' }
      open.push(response)
      response.write(delta({ content: '절반만' }))
    }
  })
  for (const stopFirst of [true, false]) {
    const agent = await begun(t)
    let heard!: () => void
    const word = () => new Promise<void>((resolve) => (heard = resolve))
    const events = { text: () => heard(), step() {}, permission: async () => false }
    let spoke = word()
    const one = agent.prompt('talk', events)
    await spoke
    const other = split(t, agent)
    await other.ready()
    spoke = word()
    const two = other.prompt('talk too', events)
    await spoke
    assert.deepEqual(
      asked.at(-1)!.messages.map((message) => message.content),
      ['You are Aibo at the desk.', 'talk', '절반만', 'talk too']
    )
    const [stopped, left] = stopFirst ? [agent, other] : [other, agent]
    const [ending, going] = stopFirst ? [one, two] : [two, one]
    stopped.interrupt()
    assert.equal(await ending, 'cancelled')
    assert.ok(left.busy)
    open.at(stopFirst ? -1 : -2)!.end(delta({}, 'stop'))
    assert.equal(await going, 'done')
  }
})

test('closing one, or making room in it, changes nothing in the other', async (t) => {
  const { tools } = await door(t, () => 'x'.repeat(20_000))
  let refuse = false
  const { asked } = await standIn(t, {
    answer({ messages }, response) {
      const { content, role } = messages.at(-1)!
      if (role === 'user' && content === 'one') return { calls: [look()] }
      if (refuse) {
        refuse = false
        response.writeHead(400).end(JSON.stringify({ error: { code: 'context_length_exceeded' } }))
        return
      }
      return { text: '네.' }
    }
  })
  const agent = await begun(t, tools)
  await say(agent, 'one')
  const other = split(t, agent)
  refuse = true
  await say(agent, 'two')
  assert.ok(answersOf(asked.at(-1)!)[0] < 4100)
  agent.close()
  await say(other, 'three')
  assert.deepEqual(answersOf(asked.at(-1)!), [20_000])
  assert.deepEqual(users(asked.at(-1)!.messages), ['one', 'three'])
})

test('a new conversation whose tools do not answer fails, and the first goes on', async (t) => {
  const deaf = createServer((_, response) => response.end('{}'))
  deaf.listen(0, '127.0.0.1')
  await once(deaf, 'listening')
  t.after(() => deaf.close())
  const { port } = deaf.address() as { port: number }
  await standIn(t)
  const agent = await begun(t)
  const other = split(t, agent, { url: `http://127.0.0.1:${port}/`, token: 'x' })
  await assert.rejects(say(other, 'hello'), /agent_unavailable/)
  assert.ok(other.closed)
  assert.equal((await say(agent, 'hello')).said, '네.')
})
