// How the stand-in speaks as `codex app-server` does. It is as strict as the real one, or stricter,
// where that protects something: nothing of the user's own set-up, and no command without asking.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, sep } = require('node:path')

const send = (data) => process.stdout.write(JSON.stringify(data) + '\n')
const threadId = 'thread-1'
let tools, turn, cwd
let turns = 0
let items = 0
let requests = 0
const total = {
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningOutputTokens: 0,
  totalTokens: 0
}
const answers = new Map()
const tell = (method, params) => send({ method, params: { threadId, turnId: turn.id, ...params } })
const started = (item) => tell('item/started', { item })
const completed = (item) => tell('item/completed', { item })

function say(text) {
  const item = { type: 'agentMessage', id: 'm' + ++items, phase: 'final_answer' }
  started({ ...item, text: '' })
  tell('item/agentMessage/delta', { itemId: item.id, delta: text })
  completed({ ...item, text })
}
function search(id, query, done) {
  if (!done) return started({ type: 'webSearch', id, query: '', action: null })
  completed({ type: 'webSearch', id, query, action: { type: 'search', query } })
}
/** A command goes the way every one of them does: announced, asked for, then run or not. */
async function run(id, line) {
  const command = `/usr/bin/zsh -lc '${line.replaceAll("'", `'"'"'`)}'`
  const commandActions = [{ type: 'unknown', command: line }]
  const item = { type: 'commandExecution', id, command, cwd, commandActions }
  started({ ...item, status: 'inProgress' })
  const { decision } = await new Promise((resolve) => {
    answers.set('ask-' + ++requests, resolve)
    send({
      id: 'ask-' + requests,
      method: 'item/commandExecution/requestApproval',
      params: {
        kind: 'command',
        threadId,
        turnId: turn.id,
        itemId: id,
        command,
        cwd,
        commandActions
      }
    })
  })
  const allowed = decision === 'accept'
  completed({ ...item, status: allowed ? 'completed' : 'declined', exitCode: allowed ? 0 : null })
  return allowed ? 'allow' : 'deny'
}

function request(method, params) {
  return new Promise((resolve, reject) => {
    const message = { jsonrpc: '2.0', method, params }
    if (!method.startsWith('notifications/')) message.id = ++requests
    const req = require('node:http')
      .request(
        tools.url,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: tools.authorization }
        },
        (res) => {
          assert(res.statusCode < 300, method + ' ' + res.statusCode)
          res.resume().on('end', resolve)
        }
      )
      .on('error', reject)
    req.end(JSON.stringify(message))
  })
}
/** The app's own folder for Codex, holding nothing but a link to the user's login. */
function ownHome() {
  const home = process.env.CODEX_HOME
  assert(home?.endsWith(sep + join('agents', 'codex')), 'CODEX_HOME is not the app’s own')
  assert.deepEqual(fs.readdirSync(home), ['auth.json'])
  assert.equal(fs.readlinkSync(join(home, 'auth.json')), join(process.env.HOME, '.codex', 'auth.json'))
}
async function start(params) {
  ownHome()
  assert.equal(params.ephemeral, true)
  assert.equal(params.approvalPolicy, 'untrusted')
  assert.equal(params.approvalsReviewer, 'user')
  cwd = params.cwd
  assert.equal(cwd, process.cwd())
  const { config } = params
  assert.equal(config.projects[cwd].trust_level, 'untrusted')
  const servers = Object.keys(config.mcp_servers ?? {})
  assert(
    servers.every((name) => name === 'aibo'),
    'servers of the user: ' + servers
  )
  for (const key of ['profile', 'model_provider', 'model_providers', 'notify', 'hooks'])
    assert(!(key in config), key)
  const server = config.mcp_servers?.aibo
  if (!server) return
  assert(params.developerInstructions)
  tools = { url: server.url, authorization: server.http_headers.authorization }
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
  await request('notifications/initialized')
  await request('tools/list')
}

/** A picture as it reached the agent, or what it was told in its place. */
function described(part) {
  if (part.type !== 'image') return part.text
  const [, type, data] = /^data:([^;]+);base64,(.*)$/.exec(part.url)
  return 'image ' + type + ' ' + Buffer.from(data, 'base64').length
}
function over(mine, status, error) {
  if (mine !== turn || mine.over) return
  mine.over = true
  total.inputTokens += 100
  total.cachedInputTokens += 40
  total.outputTokens += 10
  total.reasoningOutputTokens += 2
  total.totalTokens += 110
  tell('thread/tokenUsage/updated', { tokenUsage: { total, last: total } })
  send({
    method: 'turn/completed',
    params: { threadId, turn: { id: mine.id, status, ...(error ? { error } : {}) } }
  })
}
const models = [
  { id: 'gpt-stand-in', displayName: 'Stand-in', isDefault: true, hidden: false },
  { id: 'gpt-hidden', displayName: 'Hidden', isDefault: false, hidden: true }
]

let chosen
function serve(play) {
  let ready = false
  require('node:readline')
    .createInterface({ input: process.stdin })
    .on('line', async (line) => {
      const { id, method, params, result } = JSON.parse(line)
      const ok = (result) => send({ id, result })
      if (!method) return answers.get(id)?.(result)
      if (method === 'initialize') {
        assert(params.clientInfo.name)
        return ok({})
      }
      if (method === 'initialized') return (ready = true)
      assert(ready, method + ' before initialized')
      if (method === 'account/read') {
        const account = process.env.FIXTURE_LOGIN === 'unauthenticated' ? null : { type: 'chatgpt' }
        return ok({ account, requiresOpenaiAuth: true })
      }
      if (method === 'model/list') return ok({ data: models, nextCursor: null })
      if (method === 'thread/start') {
        await start(params)
        chosen = params.model ?? 'gpt-stand-in'
        return ok({ thread: { id: threadId }, model: params.model ?? 'gpt-stand-in' })
      }
      assert.equal(params.threadId, threadId)
      if (method === 'turn/interrupt') {
        assert.equal(params.turnId, turn.id)
        if (turn.fragile) process.exit(1)
        if (turn.lingers) say(turn.lingers)
        turn.stopped = true
        ok({})
        return over(turn, 'interrupted')
      }
      assert.equal(method, 'turn/start')
      const [first, ...rest] = params.input
      const mine = (turn = {
        id: 'turn-' + ++turns,
        text: first.text,
        shown: rest.map(described),
        tools,
        stopped: false
      })
      const begun = () => send({ method: 'turn/started', params: { threadId, turn: { id: mine.id } } })
      const accepted = () => ok({ turn: { id: mine.id, status: 'inProgress' } })
      // Either of the two may come first.
      for (const next of turns % 2 ? [begun, accepted] : [accepted, begun]) next()
      await play(mine)
      if (mine.spent)
        over(mine, 'failed', { message: 'Usage limit', codexErrorInfo: 'usageLimitExceeded' })
      else over(mine, 'completed')
    })
}

module.exports = {
  serve,
  say,
  model: () => chosen,
  search,
  run,
  /** The tools of the app are approved beforehand. It only shows that it called one. */
  async use(name, args, near, call) {
    const item = { type: 'mcpToolCall', id: 't' + ++items, server: 'aibo', tool: name }
    started({ ...item, status: 'inProgress' })
    const result = await call()
    completed({ ...item, status: result.isError ? 'failed' : 'completed' })
    return result
  },
  permit(value) {
    // It is given no server but the app's, so there is no other tool it could ask about.
    assert.equal(typeof value, 'string')
    return run('c' + ++items, value)
  },
  spent(seconds) {
    const resetsAt = Math.floor(Date.now() / 1000) + seconds
    const primary = { usedPercent: 100, windowDurationMins: 300, resetsAt }
    send({ method: 'account/rateLimits/updated', params: { rateLimits: { primary, secondary: null } } })
    turn.spent = true
  }
}
