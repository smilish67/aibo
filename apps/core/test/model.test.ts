import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { assistant } from '../src/assistant/index.ts'
import { inference } from '../src/assistant/model.ts'
import { planner } from '../src/assistant/brain-tools.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { standIn, type Answer, type Asked } from './stand-in-endpoint.ts'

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
type Reply = (response: ServerResponse) => Answer | void | Promise<Answer | void>
async function localEndpoint(t: TestContext) {
  clearModel(t)
  const replies: (Reply | Answer)[] = []
  let unexpected = 0
  t.after(() => {
    assert.equal(unexpected, 0, 'Unexpected provider requests')
    assert.equal(replies.length, 0, 'Unused provider replies')
  })
  const { asked: calls, key } = await standIn(t, {
    async answer(_, response) {
      const next = replies.shift()
      if (!next) {
        unexpected++
        response.writeHead(500).end()
        return
      }
      return typeof next === 'function' ? next(response) : next
    }
  })
  return { calls, key, replies }
}
const call = (name: string, args: object | string) => ({ name, args })
const asked = (body: Asked) => body.messages.at(-1)!.content!

test('the companion of a server speaks as the persona, apart for each project and with secrets covered', async (t) => {
  const { calls, key, replies } = await localEndpoint(t)
  const { owner, ctx, p, w, db, base, project } = await live(t, [installDesk, installWork, assistant()])
  const second = (await owner.api(base + '/projects', 'POST', { name: '보고서', keyPrefix: 'RP' }))
    .id as string
  await db.rows(
    sql`INSERT INTO characters(id,workspace_id,name,handle,model_mount_path,tts_voice_id,tts_config_json,persona_prompt,emotion_map_json,manifest_json,is_active) VALUES(${randomUUID()},${w},'시험 동료','example','/data/characters/example','v','{}','한 줄로 답해','{}','{}',1)`
  )
  const me = await owner.api('/api/auth/me')
  const memory = memoryOf(ctx, { workspaceId: w, user: me.user } as Actor)
  for (const [title, project] of [
    ['첫 번째 원칙', p],
    ['두 번째 원칙', second]
  ])
    await memory.save({ title, kind: 'decision', body: title }, { id: project, name: project })
  const ask = async (prompt: string, pid = p) =>
    (
      await owner.api(base + '/projects/' + pid + '/instructions', 'POST', {
        id: randomUUID(),
        projectId: pid,
        prompt
      })
    ).text as string

  replies.push({ text: '대답을 이어갈게요.' })
  const text = await ask('첫 대화, 인증번호 123456\n{"password":"do-not-send"}\n다음 문장')
  assert.equal(text, '대답을 이어갈게요.')
  const [first] = calls
  assert.equal(first.authorization, 'Bearer ' + key)
  assert.equal(first.model, 'stand-in')
  assert.deepEqual(
    first.messages.map((m) => m.role),
    ['system', 'user']
  )
  assert.match(first.messages[0].content!, /시험 동료\.\n한 줄로 답해/)
  assert.match(asked(first), /첫 번째 원칙[^]*다음 문장/)
  assert.ok(!/두 번째 원칙|123456|do-not-send/.test(JSON.stringify(first.messages)))

  replies.push({ text: '인증 ' + key + ' 092413\napi-key: private-value' }, { text: '정리해 볼게요.' })
  const response = await ask('echo')
  assert.ok(!response.includes(key))
  assert.ok(!/092413|private-value/.test(response))
  assert.equal(calls[1].messages[2].content, text)
  await ask('또 해 줘')
  assert.ok(!JSON.stringify(calls[2].messages).includes(key))
  assert.ok(!/092413|private-value/.test(JSON.stringify(calls[2].messages)))
  assert.deepEqual(await owner.api(project + '/issues'), [])

  replies.push({ text: '네.' })
  await ask('작업을 정리해 줘', second)
  assert.deepEqual(
    calls[3].messages.map((m) => m.role),
    ['system', 'user']
  )
  assert.match(asked(calls[3]), /두 번째 원칙/)
  assert.ok(!/첫 번째 원칙|첫 대화|이어갈게요/.test(JSON.stringify(calls[3].messages)))
})

const settings = [{ kind: 'settings', page: 'brain', label: '모델 설정' }]

test('the HTTP adapter bounds chunked bodies and ignores redirects, invalid completions and upstream errors', async (t) => {
  const { calls, replies } = await localEndpoint(t)
  const { owner, p, project, ctx } = await live(t, [installDesk, installWork, assistant()])
  replies.push(
    (res) => void res.writeHead(307, { location: '/decoy' }).end(),
    (res) => {
      // A valid answer if the byte budget is ignored.
      res.write(' '.repeat(8_000_001))
      res.end('{"choices":[{"message":{"content":"oversize"}}]}')
    },
    (res) => void res.end('{"choices":[]}'),
    (res) => void res.writeHead(503).end('{"choices":[{"message":{"content":"not valid"}}]}')
  )
  for (const prompt of ['redirect', 'chunked', 'invalid', 'unavailable']) {
    const answer = await owner.api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      prompt
    })
    assert.match(answer.text, /연결이 끊겨/, prompt)
    assert.equal(answer.links, undefined)
  }
  assert.equal(calls.length, 4)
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

test('invalid and nonexistent HTTP tools are refused to the model and write nothing', async (t) => {
  const { calls, replies } = await localEndpoint(t)
  const { owner, project, p, base } = await live(t, [installDesk, installWork, assistant()])
  const channel = { kind: 'channel', name: '새 대화' }
  replies.push(
    {
      calls: [
        call('no_such_tool', {}),
        call('constructor', {}),
        call('set_up', { things: [{ ...channel, workspaceId: randomUUID() }] }),
        call('set_up', { things: [{ kind: 'issue', name: '새 대화' }] }),
        call('set_up', '{')
      ]
    },
    { text: '하지 못했어요.' }
  )
  await owner.api(project + '/instructions', 'POST', {
    id: randomUUID(),
    projectId: p,
    prompt: '채널하나 생성해봐'
  })
  const answers = calls[1].messages.filter((m) => m.role === 'tool').map((m) => m.content!)
  assert.equal(answers.length, 5)
  for (const answer of answers) assert.match(answer, /Nothing was done|no such tool/i)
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
    { text: clarification },
    { text: speech, calls: [call('set_up', { things: [{ kind: 'channel', name: '편집실' }] })] },
    { text: '편집실을 열었어요.' }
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
  const spoken = events.filter((e) => e.type === 'speak')
  assert.equal(spoken[0].text, speech)
  assert.ok(events.findIndex((e) => e.type === 'speak') < events.findIndex((e) => e.type === 'work'))
  const channels = await owner.api(base + '/channels')
  assert.equal(channels.length, 1)
  assert.equal(channels[0].kind, 'private')
  assert.equal(channels[0].projectId, p)
  assert.equal(channels[0].name, '편집실')
  const result = events.at(-1).result
  assert.equal(result.id, input.id)
  assert.deepEqual(result.links, [{ kind: 'channel', id: channels[0].id, label: '#편집실' }])
  assert.ok(!JSON.stringify(events).includes('tool_calls'))
  assert.equal(calls.length, 3)
  assert.match(asked(calls[1]), /User: 채널하나 생성해봐$/)
  assert.equal(calls[1].messages[2].content, clarification)
  assert.equal(calls[2].messages.at(-1)!.role, 'tool')
  assert.deepEqual(await owner.api(path, 'POST', input), result)
  await owner.api(path, 'POST', { ...input, prompt: '다른 이름으로 채널 만들어 줘' }, 409)
  assert.equal(calls.length, 3)
  assert.equal((await owner.api(base + '/channels')).length, 1)
  const playback = project + '/playback/' + spoken[0].speechId
  const interrupted = { state: 'interrupted', playedMs: 200, heardCharacters: 3 }
  const heard = await fetch(origin + playback, {
    method: 'POST',
    headers: { origin, cookie: owner.cookie, 'content-type': 'application/json' },
    body: JSON.stringify(interrupted)
  })
  assert.equal(heard.status, 204)
  await owner.api(playback, 'POST', interrupted, 404)
  replies.push({ text: '여기예요.' }, { text: '네.' })
  await owner.api(path, 'POST', { projectId: p, id: randomUUID(), prompt: '다시 보여 줘' })
  assert.match(asked(calls[3]), /Where your words were cut off: .*"heardPrefixEstimate":"비공개"/)
  await owner.api(path, 'POST', { projectId: p, id: randomUUID(), prompt: '또' })
  assert.doesNotMatch(asked(calls[4]), /cut off/)
})

test('a valid queued HTTP write loses authority when the user signs out while the model thinks', async (t) => {
  const { replies, calls } = await localEndpoint(t)
  const { owner, p, project, db } = await live(t, [installDesk, installWork, assistant()])
  let answer!: (said: Answer) => void
  const thinking = new Promise<void>((started) =>
    replies.push(() => {
      started()
      return new Promise<Answer>((resolve) => (answer = resolve))
    })
  )
  const job = owner.api(
    project + '/instructions',
    'POST',
    { id: randomUUID(), projectId: p, prompt: '채널하나 생성해봐' },
    401
  )
  await Promise.race([thinking, job.then(() => assert.fail('The model was bypassed'))])
  try {
    await owner.api('/api/auth/logout', 'POST')
  } finally {
    replies.push({ text: '했어요.' })
    answer({ calls: [call('set_up', { things: [{ kind: 'channel', name: '편집실' }] })] })
  }
  await job
  assert.equal(calls.length, 2)
  assert.deepEqual(await db.rows(sql`SELECT id FROM channels`), [])
  assert.deepEqual(await db.rows(sql`SELECT id FROM approvals`), [])
})
