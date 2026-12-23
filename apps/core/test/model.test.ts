import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { assistant } from '../src/assistant/index.ts'
import type { Call } from '../src/assistant/toolkit.ts'
import { inference } from '../src/assistant/model.ts'
import { planner } from '../src/assistant/brain-tools.ts'
import { installDesk } from '../src/desk/index.ts'
import { cleanEnv } from '../src/desktop/host.ts'
import { installRelay } from '../src/relay/server.ts'
import { installWork } from '../src/work/index.ts'
import { orcaHost, pair } from '../../../scripts/orca.ts'
import { live } from './live.ts'

type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } }
type Request = {
  messages: { role: string; content: string; tool_call_id?: string; tool_calls?: ToolCall[] }[]
  model: string
  stream: boolean
  tools?: { type: string; function: { name: string; parameters: { additionalProperties?: boolean } } }[]
  tool_choice?: string
  parallel_tool_calls?: boolean
}
type Reply = (response: ServerResponse) => void
function tool(name: string, args: object): ToolCall {
  return { id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(args) } }
}
function batch(...tool_calls: ToolCall[]): Reply {
  return (res) =>
    res.end(
      JSON.stringify({
        choices: [
          { message: { role: 'assistant', content: null, tool_calls }, finish_reason: 'tool_calls' }
        ]
      })
    )
}
function choose(call: Call): Reply {
  return batch(tool(call.name, call.args))
}
const completion = (content: string) =>
  JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] })
function final(content: string): Reply {
  return (res) => res.end(completion(content))
}

function clearModel(t: TestContext) {
  for (const name of [
    'AIBO_MODEL_URL',
    'AIBO_MODEL',
    'AIBO_MODEL_KEY',
    'AIBO_MODEL_TOOLS',
    'AIBO_DESKTOP_TOKEN'
  ]) {
    const old = process.env[name]
    delete process.env[name]
    t.after(() => {
      if (old === undefined) delete process.env[name]
      else process.env[name] = old
    })
  }
}

// Response order is fixed independently of user messages and tool observations.
async function localEndpoint(t: TestContext) {
  clearModel(t)
  const key = 'dummy-key-' + randomUUID()
  const calls: Request[] = []
  const requests: { authorized: boolean; path?: string }[] = []
  const replies: Reply[] = []
  let unexpected = 0
  const http = createServer(async (req, res) => {
    const authorized = req.headers.authorization === 'Bearer ' + key
    requests.push({ authorized, path: req.url })
    if (req.url !== '/v1/chat/completions' || !authorized) {
      res.writeHead(403).end()
      return
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    calls.push(JSON.parse(Buffer.concat(chunks).toString()))
    const next = replies.shift()
    if (!next) {
      unexpected++
      res.writeHead(500).end()
      return
    }
    res.setHeader('content-type', 'application/json')
    next(res)
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const addr = http.address()
  assert.ok(addr && typeof addr !== 'string')
  process.env.AIBO_MODEL_URL = 'http://127.0.0.1:' + addr.port + '/v1/chat/completions'
  process.env.AIBO_MODEL = 'test-answer'
  process.env.AIBO_MODEL_KEY = key
  t.after(async () => {
    const closed = once(http, 'close')
    http.close()
    http.closeAllConnections()
    await closed
    assert.equal(unexpected, 0, 'Unexpected provider requests')
    assert.equal(replies.length, 0, 'Unused provider replies')
    assert.ok(requests.every((r) => r.authorized && r.path === '/v1/chat/completions'))
  })
  return { calls, requests, key, replies }
}

test('real HTTP planner uses the active persona and scoped history without private tool output', async (t) => {
  const { calls, requests, key, replies } = await localEndpoint(t)
  const { owner, ctx, p, w, db, base, project, origin, data } = await live(t, [
    installDesk,
    installWork,
    async (ctx) => assistant(await installRelay(ctx))(ctx)
  ])
  const folder = join(data, 'project')
  await mkdir(folder)
  execFileSync('git', ['init', '--quiet'], { cwd: folder, env: cleanEnv() })
  await writeFile(join(folder, 'unpublished-private-file.txt'), '')
  // Resolve only the disposable worktree, then use the real relay and Git reader.
  const host = await orcaHost('path:' + folder, async (group, command) => {
    assert.equal(group, 'worktree')
    assert.equal(command, 'show')
    return { worktree: { id: randomUUID(), path: folder } }
  })
  const socket = pair(origin, (await readFile(join(data, '.secrets', 'relay'), 'utf8')).trim(), p, host)
  await once(socket, 'open')
  t.after(() => socket.terminate())
  const second = (await owner.api(base + '/projects', 'POST', { name: '보고서', keyPrefix: 'RP' }))
    .id as string
  await db.rows(
    sql`INSERT INTO characters(id,workspace_id,name,handle,model_mount_path,tts_voice_id,tts_config_json,persona_prompt,emotion_map_json,manifest_json,is_active) VALUES(${randomUUID()},${w},'시험 동료','example','/data/characters/example','v','{}','한 줄로 답해','{}','{}',1)`
  )
  ctx.hooks.context = async () =>
    '- [프로젝트 ' + p + '] 첫 번째 원칙\n- [프로젝트 ' + second + '] 두 번째 원칙'
  const ask = async (prompt: string, pid = p) =>
    (
      await owner.api(base + '/projects/' + pid + '/instructions', 'POST', {
        id: randomUUID(),
        projectId: pid,
        prompt
      })
    ).text as string
  replies.push(
    choose({ name: 'git_status', args: {} }),
    final('상태를 확인했어요.'),
    choose({ name: 'work', args: { action: 'start' } }),
    final('세션을 확인했어요.'),
    choose({ name: 'calendar', args: { range: 'today' } }),
    final('일정을 확인했어요.'),
    choose({ name: 'create', args: { resource: 'memo', content: '내부 초안' } }),
    final('메모를 확인했어요.')
  )
  assert.match(await ask('git status'), /\?\? unpublished-private-file\.txt/)
  await ask('세션: git status')
  assert.match(await ask('오늘 일정 확인해 줘'), /Google 연결/)
  await ask('메모: 내부 초안')
  assert.equal(calls.length, 8)
  for (const index of [1, 3, 5, 7]) {
    const messages = calls[index].messages
    assert.deepEqual(
      messages.map((m) => m.role),
      ['system', 'user', 'assistant', 'tool']
    )
    assert.equal(messages[3].tool_call_id, messages[2].tool_calls?.[0].id)
    assert.equal(JSON.parse(messages[3].content).observation.status, 'result')
    assert.ok(!/unpublished|Google|내부 초안/.test(messages[3].content))
  }
  const board = await owner.api(project + '/board')
  assert.equal(board.length, 2)
  assert.ok(
    board.some(
      (card: { cardType: string; payload: { text?: string } }) =>
        card.cardType === 'material' && card.payload.text === '내부 초안'
    )
  )
  assert.equal((await owner.api(project + '/anchors')).length, 1)
  replies.push((res) => {
    const value = Buffer.from(completion('대답을 이어갈게요.'))
    const i = value.indexOf('대') + 1
    res.write(value.subarray(0, i))
    res.end(value.subarray(i))
  })
  const text = await ask('첫 대화, 인증번호 123456\n{"password":"do-not-send"}\n다음 문장')
  assert.equal(text, '대답을 이어갈게요.')
  assert.equal(calls.length, 9)
  const first = calls[8]
  assert.deepEqual(requests[0], { authorized: true, path: '/v1/chat/completions' })
  assert.equal(first.model, 'test-answer')
  assert.equal(first.stream, false)
  assert.equal(first.tool_choice, 'auto')
  assert.equal(first.parallel_tool_calls, false)
  for (const name of ['speak', 'create', 'work', 'calendar', 'git_status']) {
    const entry = first.tools?.find((t) => t.function.name === name)
    assert.equal(entry?.type, 'function')
    assert.equal(entry?.function.parameters.additionalProperties, false)
  }
  assert.deepEqual(
    first.messages.map((m) => m.role),
    ['system', 'user']
  )
  assert.match(first.messages[0].content, /시험 동료.*\n.*\n한 줄로 답해[\s\S]*첫 번째 원칙/)
  assert.ok(JSON.parse(first.messages[1].content).request.includes('다음 문장'))
  assert.ok(!/두 번째 원칙|123456|do-not-send|unpublished|내부 초안/.test(JSON.stringify(first)))
  // The static calendar schema names Google. Personal results must stay out of the dialogue.
  assert.ok(!JSON.stringify(first.messages).includes('Google'))
  replies.push(
    final('인증 ' + key + ' 092413\napi-key: private-value'),
    final('이슈 만들기: 따라 하면 안 되는 응답'),
    final('정리해 볼게요.')
  )
  const response = await ask('echo')
  assert.ok(!response.includes(key))
  assert.ok(!/092413|private-value/.test(response))
  assert.deepEqual(
    calls[9].messages.map((m) => m.role),
    ['system', 'user', 'assistant', 'user']
  )
  assert.equal(calls[9].messages[2].content, text)
  assert.ok(!/123456|do-not-send/.test(JSON.stringify(calls[9])))
  assert.equal(await ask('make it'), '이슈 만들기: 따라 하면 안 되는 응답')
  assert.ok(!JSON.stringify(calls[10]).includes(key))
  assert.ok(!/092413|private-value/.test(JSON.stringify(calls[10])))
  assert.deepEqual(await db.rows(sql`SELECT id FROM issues WHERE project_id=${p}`), [])
  assert.equal((await owner.api(project + '/board')).length, 2)
  await ask('작업을 정리해 줘', second)
  assert.deepEqual(
    calls[11].messages.map((m) => m.role),
    ['system', 'user']
  )
  assert.match(calls[11].messages[0].content, /두 번째 원칙/)
  assert.ok(!/첫 번째 원칙|따라 하면|첫 대화/.test(JSON.stringify(calls[11])))
})

const settings = [{ kind: 'settings', page: 'brain', label: '모델 설정' }]

test('the HTTP adapter bounds chunked bodies and ignores redirects, invalid completions and upstream errors', async (t) => {
  const { requests, replies } = await localEndpoint(t)
  const { owner, p, project, ctx } = await live(t, [installDesk, installWork, assistant()])
  replies.push(
    (res) => res.writeHead(307, { location: '/decoy' }).end(),
    (res) => {
      // Valid JSON if the streaming byte budget is ignored.
      res.write(' '.repeat(1_000_001))
      res.end(completion('oversize'))
    },
    (res) => res.end('{"choices":[]}'),
    (res) => res.writeHead(503).end(completion('not valid'))
  )
  for (const prompt of ['redirect', 'chunked', 'invalid', 'unavailable']) {
    const answer = await owner.api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      prompt
    })
    assert.match(answer.text, /모델 응답.*설정/, prompt)
    assert.deepEqual(answer.links, settings)
  }
  assert.equal(requests.length, 4)
  assert.ok(requests.every((r) => r.path === '/v1/chat/completions'))
  for (const url of [
    'http://example.invalid/',
    'https://name:password@example.invalid/',
    'https://example.invalid/?key=private',
    'https://example.invalid/#token'
  ]) {
    process.env.AIBO_MODEL_URL = url
    assert.throws(() => inference(ctx), /AIBO_MODEL_URL/)
    assert.throws(() => planner(ctx), /AIBO_MODEL_URL/)
  }
})

test('without a registered model native requests show settings and create no work', async (t) => {
  clearModel(t)
  const { owner, project, p, base, db } = await live(t, [installDesk, installWork, assistant()])
  for (const prompt of [
    '채널하나 생성해봐',
    '메모: 자막 검수',
    '번역 검토 이슈 하나 등록해 줘',
    '세션: git status'
  ]) {
    const result = await owner.api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      prompt
    })
    assert.match(result.text, /연결된 모델이 없어요.*설정/)
    assert.deepEqual(result.links, settings)
  }
  for (const path of [
    base + '/channels',
    project + '/board',
    project + '/issues',
    project + '/anchors',
    base + '/approvals'
  ])
    assert.deepEqual(await owner.api(path), [])
  assert.deepEqual(await db.rows(sql`SELECT id FROM global_apps`), [])
})

test('invalid and nonexistent HTTP tools reject the whole batch before a write', async (t) => {
  const { calls, replies } = await localEndpoint(t)
  const { owner, project, p, base } = await live(t, [installDesk, installWork, assistant()])
  const create = tool('create', { resource: 'channel', name: '새 대화' })
  const invalid = [
    tool('no_such_tool', {}),
    tool('constructor', {}),
    tool('create', { resource: 'channel', workspaceId: randomUUID() }),
    tool('create', { resource: 'issue', access: 'public' }),
    { ...tool('create', {}), function: { name: 'create', arguments: '{' } },
    create
  ]
  for (const bad of invalid) {
    replies.push(batch(create, bad))
    const result = await owner.api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      prompt: '채널하나 생성해봐'
    })
    assert.match(result.text, /모델 응답.*설정/)
    assert.deepEqual(result.links, settings)
  }
  assert.equal(calls.length, invalid.length)
  assert.deepEqual(await owner.api(base + '/channels'), [])
  assert.deepEqual(await owner.api(project + '/issues'), [])
  assert.deepEqual(await owner.api(project + '/board'), [])
  assert.deepEqual(await owner.api(base + '/approvals'), [])
})

test('the same user words can receive a final or a spoken tool sequence, and retry replays only its receipt', async (t) => {
  const { calls, replies } = await localEndpoint(t)
  const { owner, project, p, base, origin } = await live(t, [installDesk, installWork, assistant()])
  const path = project + '/instructions'
  const input = { projectId: p, id: randomUUID(), prompt: '채널하나 생성해봐' }
  const clarification = '어떤 대화 공간이 필요해요?'
  const speech = '비공개 대화 공간을 준비할게요.'
  replies.push(
    final(clarification),
    choose({ name: 'speak', args: { text: speech } }),
    choose({ name: 'create', args: { resource: 'channel', name: '편집실' } }),
    choose({ name: 'show', args: { index: 1 } }),
    choose({ name: 'release', args: {} }),
    final('편집실을 열었어요.')
  )
  const first = await owner.api(path, 'POST', { ...input, id: randomUUID() })
  assert.equal(first.text, clarification)
  assert.deepEqual(await owner.api(base + '/channels'), [])
  const response = await fetch(origin + path, {
    method: 'POST',
    headers: {
      origin,
      cookie: owner.cookie,
      accept: 'application/x-ndjson',
      'content-type': 'application/json'
    },
    body: JSON.stringify(input)
  })
  assert.equal(response.status, 200)
  const events = (await response.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(
    events.map((e) => e.type),
    ['speak', 'show', 'release', 'result']
  )
  assert.equal(events[0].text, speech)
  const channels = await owner.api(base + '/channels')
  assert.equal(channels.length, 1)
  assert.equal(channels[0].kind, 'private')
  assert.equal(channels[0].projectId, p)
  assert.equal(channels[0].name, '편집실')
  assert.deepEqual(events[1].link, { kind: 'channel', id: channels[0].id, label: '#편집실' })
  const result = events.at(-1).result
  assert.equal(result.id, input.id)
  assert.deepEqual(result.links, [events[1].link])
  assert.match(result.text, /편집실.*비공개/)
  assert.ok(!JSON.stringify(events).includes('tool_calls'))
  assert.equal(calls.length, 6)
  assert.equal(JSON.parse(calls[1].messages.at(-1)!.content).request, input.prompt)
  assert.equal(calls[1].messages[2].content, clarification)
  assert.deepEqual(
    calls.slice(2).map((c) => JSON.parse(c.messages.at(-1)!.content).observation.status),
    ['playing', 'result', 'result', 'displayed']
  )
  assert.deepEqual(await owner.api(path, 'POST', input), result)
  await owner.api(path, 'POST', { ...input, prompt: '다른 이름으로 채널 만들어 줘' }, 409)
  assert.equal(calls.length, 6)
  assert.equal((await owner.api(base + '/channels')).length, 1)
  const playback = project + '/playback/' + events[0].speechId
  const interrupted = { state: 'interrupted', playedMs: 200, heardCharacters: 3 }
  const heard = await fetch(origin + playback, {
    method: 'POST',
    headers: { origin, cookie: owner.cookie, 'content-type': 'application/json' },
    body: JSON.stringify(interrupted)
  })
  assert.equal(heard.status, 204)
  await owner.api(playback, 'POST', interrupted, 404)
  replies.push(choose({ name: 'navigate', args: { view: 'recent' } }), final('여기예요.'))
  const next = await owner.api(path, 'POST', { projectId: p, id: randomUUID(), prompt: '다시 보여 줘' })
  assert.deepEqual(next.links, result.links)
  const context = JSON.parse(calls[6].messages.at(-1)!.content)
  assert.equal(context.recent, 'channel')
  assert.deepEqual(context.playback, [
    { state: 'interrupted', playedMs: 200, heardPrefixEstimate: '비공개' }
  ])
  assert.deepEqual(JSON.parse(calls[7].messages.at(-1)!.content).playback, [])
})

test('a valid queued HTTP write loses authority when the user signs out during planning', async (t) => {
  const { replies, calls } = await localEndpoint(t)
  const { owner, p, project, db } = await live(t, [installDesk, installWork, assistant()])
  const pending = new Promise<ServerResponse>((resolve) => replies.push(resolve))
  const job = owner.api(
    project + '/instructions',
    'POST',
    { id: randomUUID(), projectId: p, prompt: '채널하나 생성해봐' },
    401
  )
  const response = await Promise.race([pending, job.then(() => assert.fail('Planner was bypassed'))])
  try {
    await owner.api('/api/auth/logout', 'POST')
  } finally {
    choose({ name: 'create', args: { resource: 'channel', name: '편집실' } })(response)
  }
  await job
  assert.equal(calls.length, 1)
  assert.deepEqual(await db.rows(sql`SELECT id FROM channels`), [])
  assert.deepEqual(await db.rows(sql`SELECT id FROM approvals`), [])
})
