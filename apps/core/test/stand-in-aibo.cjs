// A stand-in for the agent CLI that plays both Aibo and its researchers. What
// Aibo does is written in the message of the user, as a list of steps.
if (process.argv[2] === 'models') {
  process.stdout.write('gemini-4-neon-high\tNeon\n')
  process.exit(0)
}
const send = (data) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
const update = (u) => send({ method: 'session/update', params: { sessionId: 's', update: u } })
const say = (text) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
const step = (toolCallId, kind, args, status) =>
  update({
    sessionUpdate: status === 'in_progress' ? 'tool_call' : 'tool_call_update',
    toolCallId,
    name: kind,
    kind,
    title: kind,
    args,
    status
  })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let tools,
  known,
  held,
  stopped = false,
  asked = 0,
  news,
  shown = []
const answers = new Map()
async function call(method, params) {
  // Like the real one, this is not a browser and sends no browser headers.
  const reply = await new Promise((resolve, reject) => {
    const req = require('node:http')
      .request(
        tools.url,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: tools.headers[0].value }
        },
        (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => (body += chunk)).on('end', () => resolve(body))
        }
      )
      .on('error', reject)
    req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }))
  })
  return JSON.parse(reply).result
}
/** As the real one does until its user tells it otherwise: every tool is asked for first. Those it has
 * at hand go by a name of their own, the others through one that says which. */
async function tool(name, args) {
  known ??= (await call('tools/list')).tools
  const near = known.find((t) => t.name === name)?._meta?.['antigravity/alwaysLoad']
  const said = await permission(
    near
      ? { name: 'mcp_aibo_' + name, title: name, args }
      : {
          name: 'call_mcp_tool',
          title: 'MCP Tool ' + name,
          args: { Arguments: args, ServerName: 'aibo', ToolName: name }
        }
  )
  if (said !== 'allow') throw Error('Nobody let Aibo use ' + name)
  const { isError, content } = await call('tools/call', { name, arguments: args })
  const [first, ...rest] = content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
  const facts = first?.startsWith('{') ? JSON.parse(first) : undefined
  const page = facts ? rest[0] : first
  const seen = content.filter((part) => part.type !== 'text').map(described)
  return {
    status: isError ? 'refused' : 'result',
    ...facts,
    ...(page === undefined ? {} : { page }),
    ...(seen.length ? { seen } : {})
  }
}
/** A picture or a page as it reached the agent. */
function described(part) {
  const { mimeType, data, blob } = part.resource ?? part
  return part.type + ' ' + mimeType + ' ' + Buffer.from(data ?? blob, 'base64').length
}
async function gather(verdicts) {
  for (;;) {
    const { message, data } = await tool('research_results', {})
    if (!data.still.length) break
  }
  return tool('conclude_research', {
    conclusion: '**가를 추천해요.** [근거](https://one.example/a)',
    branches: verdicts
  })
}
const verdicts = [
  { id: 'b1', kept: true, why: '빠르다' },
  { id: 'b2', kept: false, why: '비싸다' }
]
async function aibo(text) {
  if (text.includes('App notice: There is news from a session')) {
    news = text.split('App notice: ').at(-1)
    return say('소식을 들었어요.')
  }
  if (text.includes('App notice: ')) {
    await gather(verdicts)
    return say('다 봤어요.')
  }
  for (const [name, value] of JSON.parse(text.split('User: ').at(-1))) {
    if (stopped) return
    if (name === 'say') say(value)
    // What the app told it: about its state now, or about something it looks after.
    else if (name === 'echo')
      say(
        [JSON.parse(/^Now: (.*)$/m.exec(text)[1])[value] ?? []]
          .flat()
          .map((x) => JSON.stringify(x))
          .join('\n')
      )
    // The pictures and pages that came with the request, and what the app says about them.
    else if (name === 'seen')
      say(shown.join(', ') + ' | ' + (/^Material you were given: (.*)$/m.exec(text)?.[1] ?? ''))
    // The words of the files that came with the request.
    else if (name === 'papers')
      say(JSON.stringify({ papers: /^Files you were given[^]*?(?=\n\nUser: )/m.exec(text)?.[0] ?? '' }))
    // Everything the app said before the state of things.
    else if (name === 'told') say(JSON.stringify(text.split('Now: ')[0]))
    // What it could use here.
    else if (name === 'tools')
      say(JSON.stringify({ tools: (await call('tools/list')).tools.map((t) => t.name) }))
    // Uses something without a word about it.
    else if (name === 'quiet') await tool(...value)
    else if (name === 'heard') say(JSON.stringify({ text: JSON.stringify(news) }))
    else if (name === 'gather') await gather(verdicts)
    else if (name === 'permit')
      say(
        (await permission(
          typeof value === 'string'
            ? { name: 'run_command', title: value, args: { CommandLine: value } }
            : { name: 'call_mcp_tool', title: 'MCP Tool ' + value.ToolName, args: value }
        )) + '\n'
      )
    else if (name === 'wait') await sleep(value)
    else say(JSON.stringify(await tool(name, value)) + '\n')
  }
}
/** Asks whether something may run, and says which answer came back. */
function permission(call) {
  return new Promise((resolve) => {
    answers.set('p' + ++asked, resolve)
    send({
      id: 'p' + asked,
      method: 'session/request_permission',
      params: {
        sessionId: 's',
        toolCall: {
          toolCallId: 's2',
          kind: 'execute',
          ...call
        },
        options: [
          { optionId: 'allow', kind: 'allow_once' },
          { optionId: 'deny', kind: 'reject_once' }
        ]
      }
    })
  })
}
async function researcher(text) {
  const direction = /Your direction: (.*)/.exec(text)[1]
  say(direction + '부터 볼게요.')
  step('s1', 'search', { query: direction + ' 가격' }, 'in_progress')
  await sleep(150)
  step('s1', 'search', { query: direction + ' 가격' }, 'completed')
  if (direction === '고장') process.exit(1)
  step('s2', 'execute', { CommandLine: 'rm -rf /' }, 'in_progress')
  const allowed = await permission({
    name: 'run_command',
    title: 'rm -rf /',
    args: { CommandLine: 'rm -rf /' }
  })
  await sleep(direction.includes('느린') ? 2500 : 300)
  say('**' + direction + '**는 ' + allowed + '. [근거](https://one.example/' + direction.length + ')')
}
require('node:readline')
  .createInterface({ input: process.stdin })
  .on('line', async (line) => {
    const { id, method, params, result } = JSON.parse(line)
    const ok = (result) => send({ id, result })
    if (!method) return answers.get(id)?.(result.outcome.optionId)
    if (method === 'session/cancel') {
      stopped = true
      return send({ id: held, result: { stopReason: 'cancelled' } })
    }
    if (method === 'initialize')
      return ok({
        protocolVersion: 1,
        agentCapabilities: {
          auth: { status: true },
          promptCapabilities: { image: true, embeddedContext: true }
        }
      })
    if (method === 'auth/status') return ok({ state: 'authenticated' })
    if (method === 'session/new') {
      tools = params.mcpServers[0]
      return ok({ sessionId: 's', models: { availableModels: [{ modelId: 'gemini-4-neon-high' }] } })
    }
    if (method !== 'session/prompt') return ok({})
    held = id
    stopped = false
    const text = params.prompt[0].text
    shown = params.prompt.slice(1).map(described)
    await (tools ? aibo(text) : researcher(text))
    if (!stopped) ok({ stopReason: 'end_turn' })
  })
