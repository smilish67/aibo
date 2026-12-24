import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import Fastify from 'fastify'
import type { BoardCard } from '@aibo/protocol'
import { connect, sql } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { installSecurity } from '../src/security/index.ts'
import { installAssistant } from '../src/assistant/index.ts'
import type { ResearchMap } from '../src/assistant/research.ts'
import { readingTime } from '../src/assistant/tools/research.ts'
import { installCharacters } from '../src/characters/index.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { compose } from '../src/desk/markdown.ts'
import { createAgentSession, type AgentEvents } from '../src/agents/session.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWorkSessions, workSessions } from '../src/desktop/work-sessions.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { windowProcess } from './stand-in-pc.ts'

const unix = { skip: process.platform === 'win32', timeout: 20000 }
let root: string
let restore: () => void
before(async () => {
  if (unix.skip) return
  root = await mkdtemp(join(tmpdir(), 'aibo-boundary-'))
  restore = await fakeAgent(root)
  process.env.PATH = join(root, 'bin')
  // No previews or DNS. Only the private copy of the stand-in has these pipe failures.
  const source = (await readFile(join(import.meta.dirname, 'stand-in-aibo.cjs'), 'utf8'))
    .replaceAll("'./stand-in-", `'${import.meta.dirname}/stand-in-`)
    .replace(
      '  await (tools ? aibo(text)',
      `
  if (text === 'silent') return say('시작'), new Promise(() => {})
  if (text === 'waiting') return wire.permit('검사')
  if (text === 'long tool') {
    wire.search('one', '', false)
    wire.search('one', 'more', false)
    return new Promise(() => {})
  }
  await (tools ? aibo(text)`
    )
    .replaceAll('https://one.example/', 'offline:')
    .replace(
      "if (name === 'say') say(value)",
      `
      if (name === 'partial') {
        say(value)
        return process.stdout.write('{"unfinished":', () => process.exit(1))
      }
      if (name === 'noise') process.stdout.write('x'.repeat(value) + '\\n')
      else if (name === 'say') say(value)`
    )
  await writeFile(join(root, 'bin', 'agy'), '#!' + process.execPath + '\n' + source)
  await writeFile(join(root, 'bin', 'opencode'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
})
after(async () => {
  if (!restore) return
  restore()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
})

function gate<T>() {
  let open!: (value: T) => void
  const wait = new Promise<T>((resolve) => (open = resolve))
  return { open, wait }
}

async function withinFourSeconds<T>(work: Promise<T>) {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), 4000)
  })
  try {
    return await Promise.race([work, deadline])
  } finally {
    clearTimeout(timer)
  }
}

type Step = [string, unknown]
const permission: Step = ['permit', 'npm publish']
async function setup(t: TestContext) {
  const pc = windowProcess()
  const room = await live(t, [
    async (c) => void c.app.decorate('pcTerminals', pc),
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installAssistant
  ])
  const { owner, project, p, base, origin, ctx, w } = room
  const actor: Actor = {
    user: (await owner.api('/api/auth/me')).user,
    workspaceId: w,
    role: 'owner',
    deviceId: owner.deviceId
  }
  const work = workSessions(ctx)!
  const input = (steps: Step[], projectId = p, id = randomUUID()) => ({
    id,
    projectId,
    prompt: JSON.stringify(steps),
    blockIds: []
  })
  const ask = (...steps: Step[]) => owner.api(project + '/instructions', 'POST', input(steps))
  const stop = () => owner.api(project + '/companion', 'POST', { action: 'stop' })
  const asks = base + '/assistant/asks'
  const answer = (id: string, answer: string, cookie = owner.cookie) =>
    fetch(origin + asks + '/' + id, {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ answer })
    }).then(async (r) => {
      await r.text()
      return r.status
    })
  async function stream(steps: Step[], projectId = p, id = randomUUID()) {
    const response = await fetch(origin + base + '/projects/' + projectId + '/instructions', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        origin,
        cookie: owner.cookie,
        'content-type': 'application/json',
        accept: 'application/x-ndjson'
      },
      body: JSON.stringify(input(steps, projectId, id))
    })
    assert.equal(response.status, 200)
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    let rest = ''
    return async (type: string) => {
      for (;;) {
        const at = rest.indexOf('\n')
        if (at >= 0) {
          const frame = JSON.parse(rest.slice(0, at))
          rest = rest.slice(at + 1)
          if (frame.type === type) {
            if (type === 'result') {
              while (!(await reader.read()).done) {}
              reader.releaseLock()
            }
            return frame
          }
        } else {
          const { value, done } = await reader.read()
          if (done) throw Error('Missing frame ' + type)
          rest += value
        }
      }
    }
  }
  const cards = () => owner.api(project + '/board') as Promise<BoardCard[]>
  return { ...room, actor, work, pc, ask, stream, answer, asks, stop, cards }
}

test(
  'L1: a correction during a permission question wins and retires the old choice',
  unix,
  async (t) => {
    const { stream, ask, answer, owner, asks } = await setup(t)
    const first = await stream([permission])
    const question = await first('ask')
    const next = await ask(['say', '수정한 내용이에요.'])
    assert.equal(next.text, '수정한 내용이에요.')
    await first('result')
    assert.equal(await answer(question.id, 'no'), 404)
    assert.deepEqual(await owner.api(asks), [])
  }
)

test('L2: stopping twice retires an unanswered permission before the next request', unix, async (t) => {
  const { stream, stop, answer, owner, asks } = await setup(t)
  const first = await stream([permission])
  const question = await first('ask')
  await Promise.all([stop(), stop()])
  await first('result')
  const left = await owner.api(asks)
  const status = await answer(question.id, 'no')
  assert.deepEqual([left.length, status], [0, 404])
})

test('L2: stopping while the page identifies a button prevents the pending press', unix, async (t) => {
  const { ask, pc, stop, project, owner } = await setup(t)
  const tab = { id: randomUUID(), kind: 'web', url: 'https://news.example/', title: 'News' }
  const tabs = await owner.api(project + '/tabs')
  await owner.api(project + '/tabs', 'PUT', { ...tabs, tabs: [...tabs.tabs, tab] })
  const page = tab.id.slice(0, 6)
  const site = { url: tab.url, title: tab.title, site: 'news.example', personal: false }
  Object.assign(pc.answers, {
    'page.owner': site,
    'page.now': { running: true },
    'page.look': { ...site, lines: ['[1 button Next]'] },
    'page.act': { ...site, events: [], opened: [] }
  })
  const about = gate<number>()
  const send = pc.send.bind(pc)
  pc.send = (message) => (message.op === 'page.about' ? about.open(message.ask) : send(message))
  const task = ask(['look_at_page', { page }], ['use_page', { page, steps: [{ do: 'click', on: 1 }] }])
  const reply = await withinFourSeconds(about.wait)
  assert.ok(reply)
  await stop()
  await pc.receive({ reply, value: { ...site, kind: 'button', name: 'Next', says: 'Next' } })
  await task
  assert.equal(pc.of('page.act').length, 0)
})

test('L2: stopping while a session starts also stops the new session', unix, async (t) => {
  const { ask, pc, stop, cards, work, actor } = await setup(t)
  const start = gate<(typeof pc.asked)[number]>()
  const send = pc.send.bind(pc)
  pc.send = (message) => (message.op === 'start' ? start.open(message) : send(message))
  const task = ask(['start_session', { title: '기록', task: '검토해 줘', agent: 'opencode' }])
  const launch = await Promise.race([
    start.wait,
    task.then(() => {
      throw Error('No session started')
    })
  ])
  await stop()
  await pc.receive({
    change: { target: launch.target, alive: true, used: true, worked: true, state: 'working' }
  })
  await pc.receive({ reply: launch.ask, value: 'waiting' })
  await task
  assert.deepEqual(await cards(), [])
  const id = launch.target!.tabId
  const remains = work.known(actor, id)?.alive && !pc.of('end').some((m) => m.target?.tabId === id)
  assert.equal(!!remains, false)
})

test('L2: a stop also ends its sessions when the agent breaks down over it', unix, async (t) => {
  const { stream, pc, stop } = await setup(t)
  const next = await stream([
    ['quiet', ['start_session', { title: '기록', task: '검토해 줘', agent: 'opencode' }]],
    ['say', '맡겼어요.\n'],
    ['fragile', '']
  ])
  assert.equal((await next('speak')).text, '맡겼어요.')
  const [{ target }] = pc.of('start')
  await pc.receive({ change: { target, alive: true, used: true, worked: true, state: 'working' } })
  await stop()
  await next('result')
  assert.deepEqual(
    pc.of('end').map((m) => m.target?.tabId),
    [target!.tabId]
  )
})

test(
  'L2: an agent that breaks down in the middle of a tool still hears what came of it',
  unix,
  async (t) => {
    const { ask, ctx } = await setup(t)
    const { guard } = ctx.security
    const [busy, over] = [gate<void>(), gate<void>()]
    ctx.security.guard = async (...args) => {
      busy.open()
      await over.wait
      return guard(...args)
    }
    const first = ask(['fragile', ['write_issues', { issues: [{ title: '무너지던 중' }] }]])
    await busy.wait
    const second = ask(['whole', ''])
    setTimeout(over.open, 600)
    const { whole } = JSON.parse((await second).text)
    assert.equal((await first).text, '…')
    assert.match(whole, /went on talking[^]*had made or changed: DR-\d+ [^]*무너지던 중\./)
  }
)

test('P2: two devices answering a live question settle it only once', unix, async (t) => {
  const { stream, answer, owner, asks, create } = await setup(t)
  const second = await create()
  const next = await stream([['ask', { question: '요일', choices: ['월', '화'] }]])
  const question = await next('ask')
  const first = answer(question.id, '월')
  const other = answer(question.id, '화', second.cookie)
  assert.deepEqual((await Promise.all([first, other])).sort(), [204, 404])
  assert.match((await next('result')).result.text, /월|화/)
  assert.deepEqual(await owner.api(asks), [])
  assert.equal(await answer(question.id, '화'), 404)
})

const research: Step = [
  'research',
  {
    question: '가격 비교',
    directions: [
      { title: '고장', look_for: '하나' },
      { title: '고장', look_for: '둘' }
    ]
  }
]
const finish: Step = ['conclude_research', { conclusion: '가격을 확인하지 못했어요.', branches: [] }]

test('K2: a note added by the person while research runs survives its conclusion', unix, async (t) => {
  const { stream, cards, owner, project, answer } = await setup(t)
  const next = await stream([
    research,
    ['quiet', ['ask', { question: '계속할까요?', choices: ['네', '아니요'] }]],
    finish
  ])
  const question = await next('ask')
  const [page] = await cards()
  const url = project + '/documents/' + page.id
  const { snapshot, plainText } = compose('내가 쓴 가격 메모', '가격 비교')
  const before = await owner.api(url)
  await owner.api(url, 'PUT', { revision: before.revision, snapshot, plainText })
  assert.equal((await owner.api(url)).plainText, plainText)
  await answer(question.id, '네')
  await next('result')
  assert.match((await owner.api(url)).plainText, /내가 쓴 가격 메모/)
})

test('a page of research that takes long to read is sent back once, not twice', unix, async (t) => {
  const { ask, cards, owner, project } = await setup(t)
  const conclusion = '가격은 업체마다 다르게 매겨지고 있어요. '.repeat(160)
  const long: Step = ['conclude_research', { conclusion, branches: [] }]
  const { text } = await ask(research, long, long)
  assert.match(text, /Nothing was written yet\. This page takes about 5 minutes to read/)
  assert.match(text, /The page is written/)
  const [page] = await cards()
  assert.match((await owner.api(project + '/documents/' + page.id)).plainText, /^가격은 업체마다/)
  // What counts is the reading, not the addresses of the sources.
  const link = '[값](https://example.invalid/' + 'a-long-path/'.repeat(40) + ')'
  assert.ok(readingTime('짧은 결론. '.repeat(20) + link.repeat(20)) < 1)
  assert.equal(Math.round(readingTime('a short word '.repeat(200))), 3)
})

test(
  'K1: repeated branch titles and failed searches leave one map with distinct outcomes',
  unix,
  async (t) => {
    const { ask, cards } = await setup(t)
    await ask(['say', '안녕하세요.'])
    assert.deepEqual(await cards(), [])
    await ask(research, ['gather', 0])
    const pages = await cards()
    assert.equal(pages.length, 1)
    const map = pages[0].payload.map as ResearchMap
    assert.equal(map.state, 'done')
    assert.deepEqual(
      map.branches.map((b) => [b.id, b.title, b.state]),
      [
        ['b1', '고장', 'failed'],
        ['b2', '고장', 'failed']
      ]
    )
  }
)

test(
  'F1: an interrupted word and a partial packet produce a Korean recovery message',
  unix,
  async (t) => {
    const { ask } = await setup(t)
    const result = await ask(['partial', '끝났'])
    assert.match(result.text, /연결.*다시/)
    assert.doesNotMatch(result.text, /끝났|agent_|\/|agy/i)
    const recovered = await ask(['noise', 20 * 1024 * 1024], ['say', '돌아왔어요.'])
    assert.equal(recovered.text, '돌아왔어요.')
  }
)

test('F1: a login failure explains the next step without naming a command', unix, async (t) => {
  const { ask } = await setup(t)
  process.env.FIXTURE_LOGIN = 'unauthenticated'
  try {
    const { text } = await ask(['say', '이 문장은 나오면 안 돼요.'])
    assert.match(text, /로그인/)
    assert.doesNotMatch(text, /agy/i)
  } finally {
    delete process.env.FIXTURE_LOGIN
  }
})

const switchOff = (owner: Awaited<ReturnType<typeof setup>>['owner'], base: string) =>
  owner.api(base + '/desktop', 'PUT', {
    character: 'amadeus',
    settings: {
      brain: { agent: 'off', host: 'local' },
      preferredHost: 'local',
      session: { agent: 'shell' }
    }
  })

/** What is said beside Aibo while a request runs, and the answer that stays. */
async function aloud(next: (type: string) => Promise<any>) {
  const said = await next('speak')
  const { result } = await next('result')
  assert.equal(said.text, result.text)
  return said
}

test('F2: that no agent is connected is said beside Aibo, not only written down', unix, async (t) => {
  const { owner, base, stream } = await setup(t)
  await switchOff(owner, base)
  const said = await aloud(await stream([['say', '안녕']]))
  assert.match(said.text, /연결된 에이전트가 없어서/)
  assert.deepEqual([said.original, said.quiet], [undefined, undefined])
})

test('P1: the app speaks in the language of the voice and subtitles in its own', unix, async (t) => {
  const { owner, base, stream } = await setup(t)
  await switchOff(owner, base)
  await owner.api(base + '/assistant/speaking', 'PUT', { language: 'ja', subtitles: 'both' })
  const said = await aloud(await stream([['say', '안녕']]))
  assert.match(said.text, /연결된 에이전트가 없어서/)
  assert.equal(
    said.original,
    'まだエージェントがつながっていないので、お答えできません。先にひとつつないでください。'
  )
})

test('F1: a used-up allowance is said beside Aibo', unix, async (t) => {
  const { stream } = await setup(t)
  assert.match((await aloud(await stream([['spent', 3600]]))).text, /사용 한도/)
})

test('F1: a lost login is said beside Aibo', unix, async (t) => {
  const { stream } = await setup(t)
  process.env.FIXTURE_LOGIN = 'unauthenticated'
  try {
    assert.match((await aloud(await stream([['say', '안녕']]))).text, /로그인해야/)
  } finally {
    delete process.env.FIXTURE_LOGIN
  }
})

test('F1: an agent that dies in the middle is said beside Aibo', unix, async (t) => {
  const { stream } = await setup(t)
  const next = await stream([['dies', ['ask', { question: '요일', choices: ['월', '화'] }]]])
  assert.match((await aloud(next)).text, /연결이 끊겨서/)
})

test('C5: that an answer was left out over a withdrawn right is said beside Aibo', unix, async (t) => {
  const { owner, base, p, stream, answer } = await setup(t)
  await owner.api(base + '/channels', 'POST', { name: '숲속회의', kind: 'private', projectId: p })
  const access = base + '/assistant/read-access'
  const next = await stream([
    ['quiet', ['read', { things: ['#숲속회의'] }]],
    ['quiet', ['ask', { question: '계속할까요?', choices: ['네', '아니요'] }]],
    ['say', '읽어 봤어요.']
  ])
  await owner.api(access + '/' + (await next('read-access')).id, 'POST', { decision: 'allow' })
  const question = await next('ask')
  const { binding } = await owner.api(access)
  await owner.api(access, 'PUT', { binding, category: 'channel', policy: 'deny' })
  await answer(question.id, '네')
  let said = await next('speak')
  while (said.text === '읽어 봤어요.') said = await next('speak')
  const { result } = await next('result')
  assert.equal(said.text, '일하는 동안 읽기 허용이 바뀌어서 답을 남기지 않았어요.')
  assert.equal(result.text, said.text)
})

test('F2: turning the model off after an answer leaves no invented reply or card', unix, async (t) => {
  const { owner, base, ask, cards } = await setup(t)
  assert.equal((await ask(['say', '연결됐어요.'])).text, '연결됐어요.')
  await switchOff(owner, base)
  const result = await ask(['say', '완료했어요.'])
  assert.match(result.text, /연결된 에이전트가 없어서/)
  assert.equal(result.links[0].page, 'brain')
  assert.deepEqual(await cards(), [])
})

async function transport(t: TestContext) {
  const session = createAgentSession({
    agent: 'agy',
    folder: root,
    data: root,
    host: 'local',
    model: 'gemini-4-neon-high',
    instructions: ''
  })
  t.after(() => session.close())
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await session.ready()
  const events: AgentEvents = { text() {}, step() {}, permission: async () => false }
  return { session, events }
}

test(
  'L3: a permission can wait a day but three minutes of silence after it ends the work',
  unix,
  async (t) => {
    const { session, events } = await transport(t)
    const waiting = gate<void>()
    const choice = gate<boolean>()
    const reply = session.prompt('waiting', {
      ...events,
      permission: () => {
        waiting.open()
        return choice.wait
      }
    })
    await waiting.wait
    t.mock.timers.tick(86400000)
    assert.equal(session.closed, false)
    choice.open(false)
    assert.equal(await reply, 'done')
    const said = gate<void>()
    const result = session.prompt('silent', { ...events, text: () => said.open() })
    const timedOut = assert.rejects(result, /agent_timeout/)
    await said.wait
    t.mock.timers.tick(179999)
    assert.equal(session.closed, false)
    t.mock.timers.tick(1)
    await timedOut
    assert.equal(session.closed, true)
  }
)

test('L3: a question of a tool of the app waits for the person just as long', unix, async (t) => {
  const { stream, answer } = await setup(t)
  // Every wait that takes minutes is over within a moment here.
  const real = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (run: () => void, ms = 0, ...more: []) =>
    real(run, ms >= 180_000 ? 200 : ms, ...more)
  )
  const next = await stream([['ask', { question: '어느 색이 좋아요?', choices: ['파랑', '초록'] }]])
  const question = await next('ask')
  await new Promise((resolve) => real(resolve, 1000))
  assert.equal(await answer(question.id, '초록'), 204)
  assert.match((await next('result')).result.text, /The user answered: 초록/)
})

test(
  'L3: a running tool ends twenty minutes after it was last heard of, and not before',
  unix,
  async (t) => {
    const { session, events } = await transport(t)
    const updated = gate<void>()
    let count = 0
    const result = session
      .prompt('long tool', {
        ...events,
        step() {
          if (++count === 1) t.mock.timers.tick(10 * 60_000)
          else updated.open()
        }
      })
      .catch((error: Error) => error.message)
    await updated.wait
    t.mock.timers.tick(10 * 60_000 + 1)
    assert.equal(session.closed, false)
    t.mock.timers.tick(10 * 60_000)
    const ended = session.closed
    session.close()
    assert.deepEqual([ended, await result], [true, 'agent_timeout'])
  }
)

async function sessions(t: TestContext) {
  const room = await setup(t)
  const { actor, p, work, pc, ctx } = room
  const start = (title: string) => work.start(actor, p, { title, agent: 'opencode', task: '검토해 줘' })
  const report = (tabId: string, change: object) =>
    pc.receive({
      change: {
        target: { projectId: p, areaId: 'main', tabId },
        alive: true,
        used: true,
        worked: true,
        ...change
      }
    })
  const restart = async () => {
    await work.settled()
    const app = Fastify()
    app.decorate('pcTerminals', windowProcess())
    const next = { ...ctx, app }
    await installWorkSessions(next)
    t.after(() => app.close())
    return workSessions(next)!
  }
  return { ...room, start, report, restart }
}

test(
  'L4: reloading a blocked session clears the question and reports the interruption once',
  unix,
  async (t) => {
    const { start, report, restart, actor, p } = await sessions(t)
    const { id } = await start('검토')
    await report(id, { state: 'blocked', kind: 'question' })
    const later = await restart()
    const [session] = await later.list(actor)
    assert.deepEqual(
      [session.alive, session.state, session.kind, session.news],
      [false, undefined, undefined, 'ended']
    )
    assert.equal((await later.news(actor, p)).length, 1)
    assert.deepEqual(await later.news(actor, p), [])
  }
)

test('L4: a finished result survives the terminal closing and a restart', unix, async (t) => {
  const { start, report, restart, actor, p } = await sessions(t)
  const { id } = await start('결과')
  await report(id, { state: 'done', say: '세 건을 찾았어요.' })
  await report(id, { alive: false, exitCode: 0 })
  const later = await restart()
  const [result] = await later.news(actor, p)
  assert.deepEqual([result.alive, result.news, result.say], [false, 'done', '세 건을 찾았어요.'])
})

test('L5: two windows collecting two session reports deliver each report just once', unix, async (t) => {
  const { start, report, actor, work, p, owner, base } = await sessions(t)
  const one = await start('하나')
  const two = await start('둘')
  for (const s of [one, two]) await report(s.id, { state: 'done', say: s.title })
  const other = await owner.api(base + '/projects', 'POST', { name: '다른 일', keyPrefix: 'OT' })
  assert.deepEqual(await work.news(actor, other.id), [])
  const news = await Promise.all([work.news(actor, p), work.news(actor, p)])
  assert.deepEqual(
    news
      .flat()
      .map((s) => s.say)
      .sort(),
    ['하나', '둘'].sort()
  )
})

test(
  'L5: a late watcher sees only its own project’s question when two requests share an ID',
  unix,
  async (t) => {
    const { owner, origin, p, base, stream, answer } = await setup(t)
    const other = await owner.api(base + '/projects', 'POST', { name: '다른 일', keyPrefix: 'OT' })
    const id = randomUUID()
    const first = await stream([permission], p, id)
    const a = await first('ask')
    const second = await stream([permission], other.id, id)
    const b = await second('ask')
    let frames = ''
    try {
      await new Promise<void>((resolve, reject) => {
        const req = get(
          origin + base + '/projects/' + other.id + '/companion/watch',
          {
            headers: { origin, cookie: owner.cookie },
            agent: false,
            signal: AbortSignal.timeout(5000)
          },
          (res) => {
            res.setEncoding('utf8')
            res.on('data', (chunk) => {
              frames += chunk
              if (frames.includes('\n\n')) {
                resolve()
                req.destroy()
              }
            })
            res.on('error', reject)
          }
        )
        req.on('error', reject)
      })
    } finally {
      await Promise.all([answer(a.id, 'no'), answer(b.id, 'no')])
      await Promise.all([first('result'), second('result')])
    }
    const questions = frames
      .trim()
      .split('\n')
      .map((row) => JSON.parse(row))
      .filter((f) => f.type === 'ask')
    assert.deepEqual(
      questions.map((q) => q.id),
      [b.id]
    )
  }
)

test(
  'P1: a language change during a reply takes effect for the next subtitle and keeps the voice',
  unix,
  async (t) => {
    const { owner, base, stream, answer } = await setup(t)
    const speaking = base + '/assistant/speaking'
    await owner.api(speaking, 'PUT', { language: 'ja', subtitles: 'both' })
    await owner.api('/api/language', 'PUT', { language: 'ja' })
    const next = await stream([
      ['say', '最初です。 '],
      ['quiet', ['ask', { question: '何曜日？', choices: ['月曜日', '火曜日'] }]],
      ['say', '次です。 ⟦다음이에요.⟧']
    ])
    assert.equal((await next('speak')).text, '最初です。')
    const question = await next('ask')
    await owner.api('/api/language', 'PUT', { language: 'ko' })
    await answer(question.id, '月曜日')
    const line = await next('speak')
    await next('result')
    assert.equal((await owner.api(speaking)).language, 'ja')
    assert.deepEqual([line.text, line.original], ['다음이에요.', '次です。'])
  }
)

test('L2: stop during the first map save cannot leave research running', unix, async (t) => {
  const { ask, ctx, stop, cards } = await setup(t)
  const saved = gate<void>()
  const settled = gate<void>()
  const release = gate<void>()
  const publish = ctx.security.publish
  ctx.security.publish = async (audience, event) => {
    await publish(audience, event)
    if (event.type === 'board:changed') {
      const [card] = await cards()
      const state = (card?.payload.map as ResearchMap | undefined)?.state
      if (state === 'stopped' || state === 'weighing') settled.open()
    }
    if (event.type === 'aibo:insert_card') {
      saved.open()
      await release.wait
    }
  }
  const pending = ask(research)
  try {
    await Promise.race([
      saved.wait,
      pending.then(() => {
        throw Error('No map created')
      })
    ])
    assert.equal((await stop()).ok, true)
  } finally {
    release.open()
  }
  await pending
  const [early] = await cards()
  if ((early?.payload.map as ResearchMap | undefined)?.state === 'looking') {
    await withinFourSeconds(settled.wait)
  }
  const [page] = await cards()
  const state = (page?.payload.map as ResearchMap | undefined)?.state
  ctx.security.publish = publish
  await stop()
  assert.equal(state === undefined || state === 'stopped', true, String(state))
})

test('L5: a session report stays pending when no model can deliver it', unix, async (t) => {
  const { start, report, owner, base, project, work, actor, p } = await sessions(t)
  const { id } = await start('검토')
  await report(id, { state: 'done', say: '완료했어요.' })
  await owner.api(base + '/desktop', 'PUT', {
    character: 'amadeus',
    settings: {
      brain: { agent: 'off', host: 'local' },
      preferredHost: 'local',
      session: { agent: 'shell' }
    }
  })
  await owner.api(project + '/companion', 'POST', { action: 'news', id: randomUUID() }, 409)
  assert.deepEqual(
    (await work.news(actor, p)).map((s) => s.say),
    ['완료했어요.']
  )
})

test('L2: stop frees the conversation while a question tool waits for the person', unix, async (t) => {
  const { stream, stop, ask, answer } = await setup(t)
  const first = await stream([['ask', { question: '요일', choices: ['월', '화'] }]])
  const question = await first('ask')
  await stop()
  const next = ask(['say', '다시 시작했어요.'])
  const reply = await withinFourSeconds(next)
  await answer(question.id, '월')
  await Promise.all([first('result'), next])
  assert.equal(reply?.text, '다시 시작했어요.')
})

test(
  'L4: retrying a saved request after Core restarts does not start a second session',
  unix,
  async (t) => {
    const folder = await mkdtemp(join(root, 'restart-'))
    const db = 'sqlite:' + join(folder, 'core.db')
    const pc = windowProcess()
    async function open() {
      const welcome = { run: async (_action: string): Promise<{ token?: string }> => ({}) }
      const app = await createApp(
        await connect(db),
        [
          async ({ app }) => {
            app.decorate('pcWelcome', welcome)
            app.decorate('pcTerminals', pc)
          },
          installSecurity,
          installWork,
          installCharacters,
          installDesk,
          installDesktop,
          installAssistant
        ],
        folder
      )
      t.after(() => app.close())
      const origin = await app.listen({ host: '127.0.0.1', port: 0 })
      const { token } = await welcome.run('create')
      const api = async (url: string, input?: object, replay = false) => {
        const response = await fetch(origin + url, {
          headers: {
            origin,
            cookie: 'aibo_session=' + token,
            ...(input && { 'content-type': 'application/json' })
          },
          method: input ? 'POST' : 'GET',
          body: input && JSON.stringify(input)
        })
        const value = await response.json()
        if (!replay || response.status !== 409) assert.equal(response.status, 200)
        return value
      }
      return { app, api }
    }
    const first = await open()
    const base = '/api/workspaces/' + (await first.api('/api/workspaces'))[0].id
    const p = (await first.api(base + '/projects'))[0].id
    const project = base + '/projects/' + p
    const data = {
      id: randomUUID(),
      projectId: p,
      blockIds: [],
      prompt: JSON.stringify([
        ['start_session', { title: '확인', task: '검토해 줘', agent: 'opencode' }]
      ])
    }
    await first.api(project + '/instructions', data)
    assert.equal(pc.of('start').length, 1)
    await first.app.close()
    const second = await open()
    assert.equal((await second.api(project + '/conversation'))[0].id, data.id)
    await second.api(project + '/instructions', data, true)
    assert.equal(pc.of('start').length, 1)
  }
)

test(
  'P1: an unknown saved language and a browser preference cannot change the desktop default',
  unix,
  async (t) => {
    const folder = await mkdtemp(join(root, 'language-'))
    await writeFile(join(folder, 'language'), 'unknown\n')
    const app = await createApp(await connect('sqlite::memory:'), [], folder)
    t.after(() => app.close())
    const reply = await app.inject({ url: '/api/language', headers: { cookie: 'aibo-language=zh' } })
    assert.equal(reply.statusCode, 200)
    assert.equal(reply.json().language, 'ko')
    assert.equal(reply.headers['content-language'], 'ko')
  }
)

test('K1: continuing a missing research title leaves an unrelated page untouched', unix, async (t) => {
  const { ask, cards, owner, project } = await setup(t)
  await ask(research, ['gather', 0])
  const [original] = await cards()
  const url = project + '/documents/' + original.id
  const before = await owner.api(url)
  await ask(
    [
      'research',
      {
        question: '날씨',
        continue: '없는 날씨 조사',
        directions: [{ title: '고장', look_for: '기온' }]
      }
    ],
    ['conclude_research', { conclusion: '기온은 미확인이에요.', branches: [] }]
  )
  const after = await owner.api(url)
  assert.equal(after.plainText, before.plainText)
})

test(
  'P1: a character without a language follows the app until the person chooses a voice',
  unix,
  async (t) => {
    const { db, w, owner, base } = await setup(t)
    await db.rows(sql`INSERT INTO characters(id,workspace_id,name,handle,model_mount_path,tts_voice_id,
    tts_config_json,persona_prompt,emotion_map_json,manifest_json,is_active)
    VALUES ('sample',${w},'Sample','sample','','','{}','','{}','{}',1)`)
    const path = base + '/assistant/speaking'
    assert.equal((await owner.api(path)).language, 'ko')
    await owner.api('/api/language', 'PUT', { language: 'zh' })
    assert.equal((await owner.api(path)).language, 'zh')
    await owner.api(path, 'PUT', { language: 'ja', subtitles: 'both' })
    await owner.api('/api/language', 'PUT', { language: 'ko' })
    assert.equal((await owner.api(path)).language, 'ja')
  }
)
