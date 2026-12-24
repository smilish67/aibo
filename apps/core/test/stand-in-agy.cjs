// How the stand-in speaks as AGY does: the Agent Client Protocol on stdin and stdout.
const models = [
  ['gemini-4-neon-high', 'Gemini Neon (High)'],
  ['gemini-4-neon-low', 'Gemini Neon (Low)'],
  ['gemini-helium-high', 'Gemini Helium (High)']
]
if (process.argv[2] === 'models') {
  process.stdout.write(models.map((model) => model.join('\t') + '\n').join(''))
  process.exit(0)
}
// It carries several conversations at once. What is said or asked while one of them is played belongs
// to that one.
const playing = new (require('node:async_hooks').AsyncLocalStorage)()
const conversations = new Map()
let opened = 0
function open(history) {
  const sessionId = opened++ ? 's' + opened : 's'
  conversations.set(sessionId, { sessionId, history })
  return conversations.get(sessionId)
}
const own = () => playing.getStore()
const send = (data) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
const update = (u) =>
  send({ method: 'session/update', params: { sessionId: own().sessionId, update: u } })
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
const answers = new Map()
let asked = 0
/** Asks whether something may run, and says which answer came back. */
function permission(call, sessionId = own().sessionId) {
  return new Promise((resolve) => {
    answers.set('p' + ++asked, resolve)
    send({
      id: 'p' + asked,
      method: 'session/request_permission',
      params: {
        sessionId,
        toolCall: { toolCallId: 's2', kind: 'execute', ...call },
        options: [
          { optionId: 'allow', kind: 'allow_once' },
          { optionId: 'deny', kind: 'reject_once' }
        ]
      }
    })
  })
}
const command = (line) => ({ name: 'run_command', title: line, args: { CommandLine: line } })

/** A picture or a page as it reached the agent. */
function described(part) {
  const { mimeType, data, blob } = part.resource ?? part
  return part.type + ' ' + mimeType + ' ' + Buffer.from(data ?? blob, 'base64').length
}
function serve(play) {
  require('node:readline')
    .createInterface({ input: process.stdin })
    .on('line', async (line) => {
      const { id, method, params, result } = JSON.parse(line)
      const ok = (result) => send({ id, result })
      if (!method) return answers.get(id)?.(result.outcome.optionId)
      const conversation = conversations.get(params.sessionId)
      const connect = ([server]) => server && { url: server.url, authorization: server.headers[0].value }
      if (method === 'session/cancel') {
        const turn = conversation?.turn
        if (!turn) return
        if (turn.fragile) process.exit(1)
        if (turn.lingers) playing.run(turn, () => say(turn.lingers))
        turn.stopped = true
        return send({ id: turn.held, result: { stopReason: 'cancelled' } })
      }
      if (method === 'initialize')
        return ok({
          protocolVersion: 1,
          agentCapabilities: {
            auth: { status: true },
            promptCapabilities: { image: true, embeddedContext: true }
          }
        })
      if (method === 'auth/status') return ok({ state: process.env.FIXTURE_LOGIN || 'authenticated' })
      const equip = (made) => {
        made.tools = connect(params.mcpServers)
        made.rules = params._meta?.antigravity.systemPrompt.append
      }
      if (method === 'session/new') {
        const made = open([])
        equip(made)
        return ok({
          sessionId: made.sessionId,
          models: { availableModels: models.map(([modelId]) => ({ modelId })) }
        })
      }
      if (!conversation) return send({ id, error: { code: -32602, message: 'No such conversation' } })
      if (method === 'session/fork') {
        if (process.env.FIXTURE_FORK === 'silent') return
        if (process.env.FIXTURE_FORK === 'refused')
          return send({ id, error: { code: -32603, message: 'Not forked' } })
        if (process.env.FIXTURE_FORK === 'slow') await new Promise((done) => setTimeout(done, 600))
        const made = open([...conversation.history])
        equip(made)
        return ok({ sessionId: made.sessionId })
      }
      if (method === 'session/close') {
        conversations.delete(conversation.sessionId)
        return ok({})
      }
      if (method === 'session/set_model') conversation.model = params.modelId
      if (method === 'session/set_mode') conversation.mode = params.modeId
      if (method !== 'session/prompt') return ok({})
      const mine = (conversation.turn = {
        sessionId: conversation.sessionId,
        held: id,
        text: params.prompt[0].text,
        shown: params.prompt.slice(1).map(described),
        tools: conversation.tools,
        rules: conversation.rules,
        /** What it was told before this, here or in the conversation it was copied from. */
        history: [...conversation.history],
        model: conversation.model,
        mode: conversation.mode,
        stopped: false
      })
      conversation.history.push(mine.text)
      await playing.run(mine, () => play(mine))
      // Only a turn that was answered has a price.
      const usage = { inputTokens: 100, outputTokens: 10, totalTokens: 110 }
      if (!mine.stopped) ok({ stopReason: 'end_turn', ...(mine.spent ? {} : { usage }) })
    })
}

module.exports = {
  serve,
  say,
  update,
  permission,
  current: own,
  /** The conversations that are open. */
  open: () => [...conversations.keys()],
  model: () => conversations.get(own().sessionId).model,
  /** As the real one does until its user tells it otherwise: every tool is asked for first. Those it
   * has at hand go by a name of their own, the others through one that says which. There it adds what
   * it shows to the arguments, and doesn't send them at all when the definition has no room for that. */
  async use(name, args, it, call) {
    const near = it?._meta?.['antigravity/alwaysLoad']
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
    if (near) return call()
    if (it?.inputSchema.additionalProperties === false) throw Error('toolSummary not allowed: ' + name)
    return call({ toolSummary: 'At it', toolAction: 'Working' })
  },
  /** A command, or the call of a tool of some server. */
  permit: (value, as) =>
    permission(
      typeof value === 'string'
        ? command(value)
        : { name: 'call_mcp_tool', title: 'MCP Tool ' + value.ToolName, args: value },
      as
    ),
  search: (id, query, done) => step(id, 'search', { query }, done ? 'completed' : 'in_progress'),
  run(id, line) {
    step(id, 'execute', { CommandLine: line }, 'in_progress')
    return permission(command(line))
  },
  spent(seconds) {
    own().spent = true
    const left = `${Math.floor(seconds / 3600)}h${Math.floor((seconds % 3600) / 60)}m${seconds % 60}s`
    say(
      `⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in ${left}.`
    )
  }
}
