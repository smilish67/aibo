import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { standIn, type Asked } from './stand-in-endpoint.ts'

const modules = [installWork, installCharacters, installDesk, installAssistant]
type Frame = {
  type: string
  id?: string
  title?: string
  text?: string
  step?: { label: string; done: boolean }
  result?: { text: string; links?: object[] }
}

async function server(t: TestContext) {
  const app = await live(t, modules)
  const { origin, project, p, w, base, owner, db } = app

  async function ask(cookie: string, path: string, body: object, answer?: (frame: Frame) => unknown) {
    const response = await fetch(origin + path, {
      method: 'POST',
      headers: {
        origin,
        cookie,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify(body)
    })
    assert.equal(response.status, 200)
    const frames: Frame[] = []
    let rest = ''
    const stream = response.body!.pipeThrough(new TextDecoderStream())
    for await (const chunk of stream as unknown as AsyncIterable<string>) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines.filter(Boolean)) {
        const frame = JSON.parse(line) as Frame
        frames.push(frame)
        await answer?.(frame)
      }
    }
    const text = frames.at(-1)!.result!.text
    return {
      frames,
      text,
      results: text.split('\n').flatMap((row) => (row.startsWith('{') ? [JSON.parse(row)] : []))
    }
  }
  /** Somebody who is signed in, asking Aibo in the project. */
  const asker =
    (cookie: string) =>
    (prompt: string | [string, unknown][], answer?: (frame: Frame) => unknown, more = {}) =>
      ask(
        cookie,
        project + '/instructions',
        {
          id: randomUUID(),
          projectId: p,
          blockIds: [],
          prompt: typeof prompt === 'string' ? prompt : JSON.stringify(prompt),
          ...more
        },
        answer
      )

  async function member(role: 'member' | 'guest') {
    const response = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: randomUUID() + '@example.invalid',
        password: randomBytes(18).toString('hex'),
        name: '지은'
      })
    })
    const cookie = response.headers.get('set-cookie')!.split(';')[0]
    const { user } = await response.json()
    await db.rows(
      sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${user.id},${role})`
    )
    return { cookie, id: user.id as string }
  }
  return { ...app, ask: asker(owner.cookie), asker, member }
}

/** What the model was asked for a request that holds these words. */
const about = (asked: Asked[], words: string) =>
  asked.filter((body) => body.messages.some((m) => m.role === 'user' && m.content!.includes(words)))
const names = (asked: Asked) => asked.tools!.map((tool) => tool.function.name)

test('small talk is answered by the companion, with what a server has', async (t) => {
  const { asked } = await standIn(t)
  const { ask } = await server(t)
  assert.equal((await ask('안녕')).text, '네.')
  assert.equal(asked.length, 1)
  const [system, user] = asked[0].messages
  assert.match(system.content!, /You are [^\n]+\./)
  assert.match(system.content!, /no web search, no working folder and no commands/)
  assert.match(system.content!, /No calendar is connected/)
  assert.doesNotMatch(system.content!, /real working folder|use your own|run it before you say/)
  assert.match(user.content!, /Project: 드래곤[^]*Now: [^]*User: 안녕$/)

  const tools = names(asked[0])
  for (const name of ['find', 'read', 'write_issues', 'ask', 'make', 'read_skill'])
    assert.ok(tools.includes(name), name)
  for (const name of [
    'research',
    'research_results',
    'start_session',
    'put_on_canvas',
    'save_file',
    'use_page',
    'use_app',
    'hand_over',
    // A server draws no views (desk/views.ts), so none is made that nobody could open.
    'make_view',
    'edit_view'
  ])
    assert.ok(!tools.includes(name), name)
  const { parameters } = asked[0].tools!.find((tool) => tool.function.name === 'make')!.function
  assert.deepEqual(parameters.properties.kind!.enum, ['document', 'issues', 'other'])
  // Nothing it is told points to something that is not there.
  assert.doesNotMatch(system.content!, /research|change to code/)
  assert.doesNotMatch(JSON.stringify(asked[0].tools), /session|save_file|research|use_page/i)
})

test('the parts of a skill that speak of the PC give way on a server', async (t) => {
  await standIn(t)
  const { ask } = await server(t)
  const { results } = await ask([['read_skill', { name: 'aibo', reference: 'app' }]])
  assert.match(results[0].page, /on a server that a team shares/)
  assert.doesNotMatch(results[0].page, /Tailscale|Git worktree/)
})

test('it reads, writes, takes back, asks and sees what changed since', async (t) => {
  const { asked } = await standIn(t)
  const { ask, api, project, base, owner } = await server(t).then((app) => ({
    ...app,
    api: app.owner.api
  }))
  await api(project + '/issues', 'POST', { title: '자막 검수' })
  const read = await ask([['read', { things: ['DR-1'] }]])
  assert.match(read.results[0].page, /자막 검수/)

  let undo = ''
  const wrote = await ask([['write_issues', { issues: [{ title: '음성 정리' }] }]], (frame) => {
    if (frame.type === 'undo') undo = frame.id!
  })
  assert.equal(wrote.results[0].status, 'result')
  assert.equal((await api(project + '/issues')).length, 2)
  assert.ok(undo)
  await owner.api(base + '/assistant/undo/' + undo, 'POST', {}, 204)
  assert.equal((await api(project + '/issues')).length, 1)

  const chose = await ask(
    [['ask', { question: '어느 쪽이 좋을까요?', choices: ['가', '나'] }]],
    async (frame) => {
      if (frame.type === 'ask')
        await api(base + '/assistant/asks/' + frame.id, 'POST', { answer: '나' }, 204)
    }
  )
  assert.match(chose.results[0].message, /answered: 나/)

  await api(project + '/issues', 'POST', { title: '누가 그사이 만든 일' })
  await ask([['say', '봤어요.']])
  const last = asked.at(-1)!.messages
  assert.match(last.at(-1)!.content!, /Changed in the project since:\n[^]*누가 그사이 만든 일/)
  // The conversation goes on: what was said and answered before is still in it.
  assert.ok(last.filter((message) => message.role === 'user').length >= 4)
})

test('two members have their own Aibo and nothing of one reaches the other', async (t) => {
  const { asked } = await standIn(t)
  const { ask, asker, member, owner, project, p, base, origin, db } = await server(t)
  const other = await member('member')
  const theirs = asker(other.cookie)

  const room = await owner.api(base + '/channels', 'POST', {
    name: '연봉',
    kind: 'private',
    projectId: p
  })
  await owner.api(base + '/channels/' + room.id + '/messages', 'POST', {
    clientMsgId: randomUUID(),
    contentMd: '올해 인상률은 비밀이에요'
  })
  const mine = await ask([['read', { things: ['#연봉'] }]], async (frame) => {
    if (frame.type === 'read-access')
      await owner.api(base + '/assistant/read-access/' + frame.id, 'POST', { decision: 'once' })
  })
  assert.match(mine.results[0].page, /인상률은 비밀/)
  const hers = await theirs([
    ['read', { things: ['#연봉'] }],
    ['find', { words: '인상률' }]
  ])
  assert.doesNotMatch(hers.text, /인상률은 비밀/)
  const hersAsked = about(asked, '"find",{"words":"인상률"}')
  assert.ok(hersAsked.length)
  assert.doesNotMatch(JSON.stringify(hersAsked), /비밀이에요/)

  // A question of one is nothing the other one sees, can answer or can take back.
  let undo = ''
  await ask([['write_issues', { issues: [{ title: '내 것' }] }]], (frame) => {
    if (frame.type === 'undo') undo = frame.id!
  })
  const post = (path: string, body: object) =>
    fetch(origin + path, {
      method: 'POST',
      headers: { origin, cookie: other.cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
  assert.equal((await post(base + '/assistant/undo/' + undo, {})).status, 410)
  await ask([['ask', { question: '나만 보는 질문', choices: ['가', '나'] }]], async (frame) => {
    if (frame.type !== 'ask') return
    const waiting = await fetch(origin + base + '/assistant/asks', {
      headers: { cookie: other.cookie }
    })
    assert.deepEqual(await waiting.json(), [])
    assert.equal((await post(base + '/assistant/asks/' + frame.id, { answer: '가' })).status, 404)
    await owner.api(base + '/assistant/asks/' + frame.id, 'POST', { answer: '나' }, 204)
  })
  const spoken: string[] = []
  await ask([['say', '주인에게만 하는 말이에요.']], (frame) => {
    if (frame.type === 'speak') spoken.push(frame.text!)
  })
  assert.match(spoken.join(), /주인에게만/)
  const next = await theirs([['told', 0]])
  assert.doesNotMatch(next.text, /can_be_undone|주인에게만|내 것.*undone/)
  const whole = about(asked, '["told",0]').at(-1)!
  assert.doesNotMatch(JSON.stringify(whole), /주인에게만|나만 보는 질문|비밀이에요/)

  // Each conversation has a token of its own, and many of them stay open side by side.
  const more = await Promise.all(
    Array.from({ length: 2 }, async () => asker((await member('member')).cookie))
  )
  await Promise.all(more.map((one) => one('안녕')))
  const again = await theirs('또 안녕')
  assert.equal(again.text, '네.')
  assert.ok(asked.at(-1)!.messages.filter((message) => message.role === 'user').length >= 3)
  assert.ok(await db.one(sql`SELECT 1 FROM issues WHERE title='내 것'`))
  assert.ok((await owner.api(project + '/issues')).length)

  const guest = await member('guest')
  const refused = await fetch(origin + project + '/instructions', {
    method: 'POST',
    headers: { origin, cookie: guest.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ id: randomUUID(), projectId: p, blockIds: [], prompt: '안녕' })
  })
  assert.equal(refused.status, 403)
})

test('R2: a shared file goes to the model with the person’s word, or that of whoever runs the server', async (t) => {
  const { asked } = await standIn(t)
  const { ask, owner, project, base, origin } = await server(t)
  const form = new FormData()
  form.set('file', new File(['예산은 350000원이에요.'], '예산.txt'))
  const added = await fetch(origin + project + '/files', {
    method: 'POST',
    headers: { cookie: owner.cookie, origin },
    body: form
  })
  assert.ok(added.ok)
  const { id } = await added.json()
  const read = async (decision: string) => {
    const before = asked.length
    const kinds: string[] = []
    await ask([['read', { things: [id] }]], async (frame) => {
      kinds.push(frame.type)
      if (frame.type === 'read-access')
        await owner.api(base + '/assistant/read-access/' + frame.id, 'POST', { decision })
    })
    const told = JSON.stringify(asked.slice(before).map(({ messages }) => messages.slice(-1)))
    return { questions: kinds.filter((kind) => kind === 'read-access').length, told }
  }
  const no = await read('skip')
  assert.equal(no.questions, 1)
  assert.doesNotMatch(no.told, /350000/)
  const once = await read('once')
  assert.equal(once.questions, 1)
  assert.match(once.told, /350000/)

  const before = process.env.AIBO_MODEL_FILE_CONTEXT
  t.after(() => {
    if (before === undefined) delete process.env.AIBO_MODEL_FILE_CONTEXT
    else process.env.AIBO_MODEL_FILE_CONTEXT = before
  })
  process.env.AIBO_MODEL_FILE_CONTEXT = '1'
  const given = await read('skip')
  assert.equal(given.questions, 0)
  assert.match(given.told, /350000/)
})

test('a saved folder of a project is not touched', async (t) => {
  await standIn(t)
  const { ask, db, p, owner, data } = await server(t)
  const folder = data + '/somewhere-else'
  await db.rows(
    sql`INSERT INTO project_areas(project_id,user_id,id,name,host,kind,folder)
      VALUES(${p},${owner.userId},'main','Main','local','folder',${folder})`
  )
  await ask('안녕')
  const { stat } = await import('node:fs/promises')
  await assert.rejects(stat(folder), { code: 'ENOENT' })
})

test('each browser keeps its own language, also while tools are at work', async (t) => {
  const { asked } = await standIn(t)
  const { asker, owner } = await server(t)
  const japanese = asker(owner.cookie + '; aibo-language=ja')
  const steps: string[] = []
  const answer = await japanese(
    [
      ['find', { words: '없는 것' }],
      ['set_language', { app: 'en' }]
    ],
    (frame) => {
      if (frame.step?.done) steps.push(frame.step.label)
    }
  )
  assert.match(asked[0].messages[0].content!, /The app is set to Japanese/)
  assert.match(steps[0], /[぀-ヿ]/)
  // Nothing made it speak of a change of language, and the server keeps its own.
  assert.equal(answer.results[0].user, undefined)
  assert.equal(answer.results[1].status, 'refused')
})

test('what stops the model is said in the language of the app', async (t) => {
  let status = 429
  await standIn(t, {
    answer: (_, response) => void response.writeHead(status).end()
  })
  const { ask } = await server(t)
  const limit = await ask('안녕')
  assert.match(limit.text, /사용 한도/)
  assert.deepEqual(limit.frames.at(-1)!.result!.links ?? [], [])
  status = 404
  assert.match((await ask('안녕')).text, /서버를 관리하는 분/)
  status = 500
  assert.match((await ask('안녕')).text, /연결이 끊겨/)
})

test('without a model of the server nothing answers in its place', async (t) => {
  const { asked } = await standIn(t)
  delete process.env.AIBO_MODEL_URL
  const { ask, owner, project, p } = await server(t)
  assert.match((await ask('안녕')).text, /연결된 모델이 없어요/)
  await owner.api(
    project + '/companion',
    'POST',
    { action: 'say', id: randomUUID(), prompt: '안녕', blockIds: [] },
    409
  )
  assert.ok(p)
  assert.equal(asked.length, 0)
})

test('P2: a question about reading waits for a device that comes back', async (t) => {
  await standIn(t)
  const { owner, base, project, p, origin } = await server(t)
  const room = await owner.api(base + '/channels', 'POST', {
    name: '연봉',
    kind: 'private',
    projectId: p
  })
  await owner.api(base + '/channels/' + room.id + '/messages', 'POST', {
    clientMsgId: randomUUID(),
    contentMd: '7%'
  })
  const watch = async () => {
    const leave = new AbortController()
    const response = await fetch(origin + project + '/companion/watch', {
      headers: { cookie: owner.cookie },
      signal: leave.signal
    })
    const frames: (Frame & { category?: string; subject?: string })[] = []
    void (async () => {
      let rest = ''
      const stream = response.body!.pipeThrough(new TextDecoderStream())
      for await (const chunk of stream as unknown as AsyncIterable<string>) {
        const lines = (rest + chunk).split('\n')
        rest = lines.pop()!
        for (const line of lines.filter(Boolean)) frames.push(JSON.parse(line))
      }
    })().catch(() => {})
    const next = async (type: string) => {
      for (let tries = 0; tries < 300; tries++) {
        const found = frames.find((frame) => frame.type === type)
        if (found) return found
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      return assert.fail('no ' + type)
    }
    return { next, leave: () => leave.abort() }
  }
  const first = await watch()
  await owner.api(project + '/companion', 'POST', {
    action: 'say',
    id: randomUUID(),
    prompt: JSON.stringify([['read', { things: ['#연봉'] }]])
  })
  const asked = await first.next('read-access')
  first.leave()

  const again = await watch()
  t.after(again.leave)
  assert.equal((await again.next('read-access')).id, asked.id)
  const [waiting] = await owner.api(base + '/assistant/asks')
  assert.deepEqual(
    [waiting.id, waiting.kind, waiting.subject, waiting.projectId],
    [asked.id, 'read-access', '#연봉', p]
  )
  await owner.api(base + '/assistant/read-access/' + asked.id, 'POST', { decision: 'once' })
  await again.next('over')
  assert.deepEqual(await owner.api(base + '/assistant/asks'), [])
})
