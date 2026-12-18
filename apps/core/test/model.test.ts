import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { assistant } from '../src/assistant/index.ts'
import { inference } from '../src/assistant/model.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'

type Call = { messages: { role: string; content: string }[]; model: string; stream: boolean }
async function localEndpoint(t: TestContext) {
  const key = 'dummy-key-' + randomUUID()
  const calls: Call[] = []
  const requests: { auth?: string; path?: string }[] = []
  const http = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push({ auth: req.headers.authorization, path: req.url })
    if (req.url !== '/v1/chat/completions' || req.headers.authorization !== 'Bearer ' + key) {
      res.writeHead(403).end()
      return
    }
    const call: Call = JSON.parse(Buffer.concat(chunks).toString())
    calls.push(call)
    const command = JSON.parse(call.messages.at(-1)!.content).request
    const reply = (content: string) => JSON.stringify({ choices: [{ message: { content } }] })
    if (command === 'redirect') {
      res.writeHead(307, { location: '/decoy' }).end()
    } else if (command === 'chunked') {
      // Parses as a valid completion if the response byte budget isn't enforced.
      res.writeHead(200, { 'content-type': 'application/json' })
      res.write(' '.repeat(1_000_001))
      res.end(reply('oversize'))
    } else if (command === 'invalid') {
      res.end('{"choices":[]}')
    } else if (command === 'unavailable') {
      res.writeHead(503).end(reply('not valid'))
    } else if (command === 'echo') {
      res.end(reply('인증 ' + key + ' 092413\napi-key: private-value'))
    } else if (command === 'make it') {
      res.end(reply('이슈 만들기: 따라 하면 안 되는 응답'))
    } else {
      const value = Buffer.from(reply('대답을 이어갈게요.'))
      const i = value.indexOf('대') + 1
      res.write(value.subarray(0, i))
      res.end(value.subarray(i))
    }
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const addr = http.address()
  assert.ok(addr && typeof addr !== 'string')
  const previous = { ...process.env }
  process.env.AIBO_MODEL_URL = 'http://127.0.0.1:' + addr.port + '/v1/chat/completions'
  process.env.AIBO_MODEL = 'test-answer'
  process.env.AIBO_MODEL_KEY = key
  t.after(async () => {
    for (const k of ['AIBO_MODEL_URL', 'AIBO_MODEL', 'AIBO_MODEL_KEY']) {
      if (previous[k] === undefined) delete process.env[k]
      else process.env[k] = previous[k]
    }
    const closed = once(http, 'close')
    http.close()
    http.closeAllConnections()
    await closed
  })
  return { calls, requests, key }
}

test('real HTTP answer adapter uses the active persona and private project history, never tool output', async (t) => {
  const { calls, requests, key } = await localEndpoint(t)
  const { owner, ctx, p, w, db, base, project } = await live(t, [
    installDesk,
    installWork,
    assistant({
      read: async (_a, _p, text) =>
        text === 'git status' ? { text: 'unpublished-private-file.txt' } : undefined
    })
  ])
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
  assert.equal(await ask('git status'), 'unpublished-private-file.txt')
  await ask('세션: git status')
  await ask('오늘 일정 확인해 줘')
  await ask('메모: 내부 초안')
  assert.equal(calls.length, 0)
  const text = await ask('첫 대화 123456\n{"password":"do not send"}\n다음 문장')
  assert.equal(text, '대답을 이어갈게요.')
  assert.equal(calls.length, 1)
  const first = calls[0]
  assert.deepEqual(requests[0], { auth: 'Bearer ' + key, path: '/v1/chat/completions' })
  assert.equal(first.model, 'test-answer')
  assert.equal(first.stream, false)
  assert.deepEqual(
    first.messages.map((m) => m.role),
    ['system', 'user']
  )
  assert.match(first.messages[0].content, /시험 동료.*\n.*\n한 줄로 답해[\s\S]*첫 번째 원칙/)
  assert.match(JSON.parse(first.messages[1].content).request, /다음 문장/)
  assert.doesNotMatch(
    JSON.stringify(first),
    /두 번째 원칙|123456|do not send|unpublished|Google|내부 초안/
  )
  const response = await ask('echo')
  assert.ok(!response.includes(key))
  assert.doesNotMatch(response, /092413|private-value/)
  assert.deepEqual(
    calls[1].messages.map((m) => m.role),
    ['system', 'user', 'assistant', 'user']
  )
  assert.equal(await ask('make it'), '이슈 만들기: 따라 하면 안 되는 응답')
  assert.deepEqual(await db.rows(sql`SELECT id FROM issues WHERE project_id=${p}`), [])
  assert.equal((await owner.api(project + '/board')).length, 2)
  await ask('작업을 정리해 줘', second)
  assert.deepEqual(
    calls[3].messages.map((m) => m.role),
    ['system', 'user']
  )
  assert.match(calls[3].messages[0].content, /두 번째 원칙/)
  assert.doesNotMatch(JSON.stringify(calls[3]), /첫 번째 원칙|따라 하면|첫 대화/)
})

test('the answer adapter bounds chunked bodies and ignores redirects, invalid completions and upstream errors', async (t) => {
  const { requests } = await localEndpoint(t)
  const { owner, p, project, ctx } = await live(t, [installDesk, installWork, assistant()])
  for (const prompt of ['redirect', 'chunked', 'invalid', 'unavailable']) {
    const answer = await owner.api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      prompt
    })
    assert.match(answer.text, /보드와 이슈/, prompt)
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
  }
})
