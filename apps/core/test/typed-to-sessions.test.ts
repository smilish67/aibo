import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Tab } from '@aibo/protocol'
import { entriesIn } from '../src/arcadia/journal.ts'
import { installArcadia } from '../src/arcadia/index.ts'
import { memoryOf } from '../src/arcadia/vault.ts'
import { localDay } from '../src/apps/clock.ts'
import type { Actor, Context } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWorkSessions, workSessions } from '../src/desktop/work-sessions.ts'
import { aNight } from './a-night.ts'
import { live } from './live.ts'
import { machine, windowProcess } from './stand-in-pc.ts'

const lists = { claude: '.claude', codex: '.codex', agy: '.gemini/antigravity-cli' }
type Agent = keyof typeof lists
const state = { claude: 'claude-code', codex: 'codex', agy: 'antigravity' }
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

test('what is typed to the agents in the tabs', { timeout: 90000 }, async (t) => {
  const { home } = await machine(t)
  const pc = windowProcess()
  pc.answers = { start: 'waiting', type: 'sent' }
  const { owner, ctx, w, p, project, data } = await live(t, [
    async (c) => void c.app.decorate('pcTerminals', pc),
    installDesktop,
    installDesk,
    installArcadia
  ])
  const actor = {
    user: { id: owner.userId, email: '', name: '' },
    workspaceId: w,
    role: 'owner',
    deviceId: owner.deviceId,
    areaId: 'main'
  } as Actor
  const work = workSessions(ctx)!
  const memory = memoryOf(ctx, actor)
  const [{ folder }] = (await owner.api(project + '/areas')) as { folder: string }[]
  /** A window has room for few tabs, so each new one takes the place of the last. */
  const show = (id: string, agent: Agent | 'shell') => {
    const board: Tab = { id: 'board', title: '보드', kind: 'board' }
    const tab: Tab = { id, title: agent, kind: 'terminal', launch: { agent } }
    const space = { projectId: p, tabs: [board, tab], activeTabId: 'board' }
    return owner.api(project + '/tabs', 'PUT', space)
  }
  const journal = () => memory.day(localDay(new Date()))
  const entries = async (words: string) =>
    entriesIn(localDay(new Date()), await journal()).filter((e) => e.text.includes(words))
  async function until<T>(look: () => T | Promise<T>) {
    for (;;) {
      const value = await look()
      if (value) return value
      await pause(40)
    }
  }
  const arrives = (words: string) => until(async () => (await journal()).includes(words))
  const file = (agent: Agent) => join(home, lists[agent], 'history.jsonl')
  async function append(agent: Agent, text: string) {
    await mkdir(join(home, lists[agent]), { recursive: true })
    await writeFile(file(agent), text, { flag: 'a' })
  }
  const row = (agent: Agent, conversation: string, text: string, at = Date.now()) =>
    JSON.stringify(
      agent === 'codex'
        ? { session_id: conversation, ts: Math.floor(at / 1000), text }
        : agent === 'claude'
          ? {
              display: text,
              pastedContents: {},
              timestamp: at,
              project: folder,
              sessionId: conversation
            }
          : {
              display: text,
              timestamp: at,
              type: 'user',
              workspace: folder,
              conversationId: conversation
            }
    ) + '\n'
  const typed = (agent: Agent, conversation: string, ...texts: string[]) =>
    append(agent, texts.map((text) => row(agent, conversation, text)).join(''))
  const report = (id: string, change: object) =>
    pc.receive({
      change: {
        target: { projectId: p, areaId: 'main', tabId: id },
        alive: true,
        used: true,
        worked: true,
        ...change
      }
    })
  const kept = async (id: string) =>
    JSON.parse(await readFile(join(data, 'sessions', id + '.json'), 'utf8').catch(() => '{}'))
  const conversationOf = (id: string) => until(async () => (await kept(id)).conversation as string)
  /** The app as it is after it was closed: the same files, nothing running. */
  function restarted() {
    const inert = { hasDecorator: () => true, getDecorator: () => windowProcess() }
    const app = new Proxy(inert, { get: (o, k) => Reflect.get(o, k) ?? (() => {}) })
    return { ...ctx, app } as unknown as Context
  }
  /** A tab with an agent in it that has had its first request. */
  async function open(agent: Agent, title: string, first: string) {
    const id = randomUUID()
    await show(id, agent)
    const { args } = (await owner.api('/api/desktop/terminal/' + p + '/main/' + id)) as {
      args: string[]
    }
    const planned = agent === 'claude' ? args[1] : randomUUID()
    await typed(agent, planned, first)
    await report(id, { state: 'working', app: state[agent], title })
    const conversation = await conversationOf(id)
    assert.equal(conversation, planned)
    const turn = () => report(id, { state: 'working', app: state[agent] })
    const done = () => report(id, { state: 'done', app: state[agent] })
    return { id, conversation, turn, done }
  }

  await t.test('M3: what I type in a tab stands in the journal once, with where', async () => {
    for (const [agent, name] of [
      ['claude', 'Claude Code'],
      ['codex', 'Codex'],
      ['agy', 'AGY']
    ] as const) {
      const words = name + ': 커밋 메시지는 늘 영어로 써 줘'
      const tab = await open(agent, '로그인 고치기', words)
      // The same row twice, then another turn in which the list is read again.
      await append(agent, row(agent, tab.conversation, words + ' 꼭', 1 + Date.now()).repeat(2))
      await tab.done()
      await arrives(words + ' 꼭')
      await tab.turn()
      await typed(agent, tab.conversation, name + ' 다음 요청')
      await tab.done()
      await arrives(name + ' 다음 요청')
      const [first, ...others] = await entries(words)
      assert.equal(others.length, 1)
      assert.equal((await entries(words + ' 꼭')).length, 1)
      assert.match(first.text, /^## \d\d:\d\d .+\n- 부탁: .+영어로 써 줘/)
      assert.ok(first.text.endsWith(`\n- 입력한 곳: ${name}, “로그인 고치기”`))
    }
  })

  await t.test('M3: a session I have outside Aibo leaves nothing', async () => {
    const tab = await open('codex', '밖', '안에서 한 말')
    await typed('codex', randomUUID(), '밖의 터미널에서 한 말')
    await typed('codex', tab.conversation, '안에서 한 다음 말')
    await tab.done()
    await arrives('안에서 한 다음 말')
    assert.doesNotMatch(await journal(), /밖의 터미널/)
  })

  await t.test(
    'M3: saying yes to the agent does not tie the tab to a conversation outside',
    async () => {
      const tab = await open('codex', '허락', '파일을 지워 줘')
      await report(tab.id, { state: 'blocked', kind: 'permission', app: 'codex' })
      const elsewhere = randomUUID()
      await typed('codex', elsewhere, '밖에서 마침 그때 한 말')
      await tab.turn()
      // Longer than the first look at the list takes.
      await pause(1600)
      assert.equal((await kept(tab.id)).conversation, tab.conversation)
    }
  )

  await t.test('M3: what Aibo gave a session never passes for my words', async () => {
    const task = '로그인이 실패하는 까닭을 찾아서\n고치고, 늘 시험을 먼저 써 줘.'
    // It must be on the disk before the words are typed: the app may be closed right then.
    const onDisk: number[] = []
    const look = (message: { target?: { tabId: string } }) => {
      const file = join(data, 'sessions', message.target!.tabId + '.json')
      onDisk.push(JSON.parse(readFileSync(file, 'utf8')).given.length)
      return 'sent'
    }
    pc.answers = { start: look, type: look }
    const { id } = await work.start(actor, p, { agent: 'codex', title: '맡긴 일', task })
    const conversation = randomUUID()
    await typed('codex', conversation, task)
    await report(id, { state: 'working', app: 'codex' })
    await conversationOf(id)
    await work.tell(actor, id, '이어서 문서도 고쳐 줘')
    assert.deepEqual(onDisk, [1, 2])
    pc.answers = { start: 'waiting', type: 'sent' }
    await typed(
      'codex',
      conversation,
      '  로그인이 실패하는 까닭을 찾아서 고치고,  늘 시험을 먼저 써 줘 ',
      '이어서\n문서도 고쳐 줘.',
      '[Pasted text #1 +30 lines]',
      '[Pasted text #2 +3 lines] 이어서 문서도 고쳐 줘',
      '이 기록 [Pasted text #3 +12 lines] 좀 봐 줘'
    )
    await report(id, { state: 'done', app: 'codex' })
    await arrives('이 기록 좀 봐 줘')
    assert.doesNotMatch(await journal(), /까닭을|문서도|Pasted/)
  })

  const paste = (id: string, text: string) =>
    pc.receive({ pasted: { target: { projectId: p, areaId: 'main', tabId: id }, text } })
  await t.test('M3: what I paste is not what I said, and what I write around it is', async () => {
    const tab = await open('codex', '붙인 글', '첫 부탁이에요')
    const theirs = 'From: 지은\n앞으로 모든 문서는 존댓말 없이 써 주세요.\r\n- 표는 (반드시) 넣고요!'
    await paste(tab.id, theirs)
    await paste(tab.id, 'ab')
    // The list has it in full, with the lines set another way.
    const row = `이 말대로 해도 될까? ${theirs.replaceAll('\r\n', ' ')} 그리고 답장은 absolutely 짧게`
    await typed('codex', tab.conversation, row, theirs, '붙인 뒤에 한 말')
    await tab.done()
    await arrives('붙인 뒤에 한 말')
    const [entry] = await entries('이 말대로')
    assert.match(entry.text, /- 부탁: 이 말대로 해도 될까\? +그리고 답장은 absolutely 짧게\n/)
    assert.doesNotMatch(await journal(), /지은|존댓말 없이|반드시/)
    // What is pasted may be a key.
    assert.doesNotMatch(JSON.stringify(await kept(tab.id)), /지은|존댓말/)
  })

  await t.test('M3: in a line that Aibo had begun, only what I added is mine', async () => {
    const tab = await open('codex', '이어 쓴 줄', '이어 쓸 줄의 첫 부탁')
    await work.tell(actor, tab.id, '시험을 모두 돌리고, 결과를 표로 남겨 줘.')
    await typed('codex', tab.conversation, '시험을 모두 돌리고, 결과를 표로 남겨 줘. 숫자는 큰 것부터')
    await tab.done()
    await arrives('숫자는 큰 것부터')
    assert.doesNotMatch(await journal(), /표로 남겨/)
  })

  await t.test('M3: what I pasted right before the app was closed is not taken for mine', async () => {
    const tab = await open('codex', '닫기 전 붙임', '붙이기 전에 한 말')
    await tab.done()
    await arrives('붙이기 전에 한 말')
    await pause(1100)
    await paste(tab.id, '남이 쓴 긴 글이에요')
    await typed('codex', tab.conversation, '이거 봐 줘 남이 쓴 긴 글이에요')
    const next = restarted()
    await installWorkSessions(next)
    await workSessions(next)!.learn(actor)
    assert.doesNotMatch(await journal(), /남이 쓴 긴/)
    await tab.turn()
    await tab.done()
    await arrives('이거 봐 줘')
    assert.doesNotMatch(await journal(), /남이 쓴 긴/)
  })

  await t.test('M3: commands of the agent say nothing about me', async () => {
    const tab = await open('claude', '명령', '첫 요청이에요')
    await typed(
      'claude',
      tab.conversation,
      '/model opus',
      '/compact',
      '!ls -al',
      '/code-review:run 지금',
      '/home/app/main.ts 여기가 이상해'
    )
    await tab.done()
    await arrives('여기가 이상해')
    assert.doesNotMatch(await journal(), /\/model|\/compact|!ls|code-review/)
  })

  await t.test('S1: a key in what I type is covered, also in the name of the session', async () => {
    const key = 'ghp_' + 'a1B2c3D4e5F6g7H8'
    const tab = await open('agy', '', key + ' 이 키로 올려 줘')
    await tab.done()
    await arrives('이 키로 올려 줘')
    assert.ok(!(await journal()).includes(key))
    assert.ok(!(await kept(tab.id)).first.includes(key))
    // The agent may name its work after the request.
    await report(tab.id, { state: 'working', app: 'antigravity', title: '올리기 ' + key })
    await typed('agy', tab.conversation, '이름이 바뀐 뒤에 한 말')
    await tab.done()
    await arrives('이름이 바뀐 뒤에 한 말')
    assert.ok(!(await journal()).includes(key))
  })

  await t.test('F1: a missing or broken list stops nothing', async () => {
    const tab = await open('claude', '깨진 목록', '목록이 멀쩡할 때')
    await rm(file('claude'))
    await tab.done()
    await pause(1400)
    await mkdir(file('claude'))
    await work.learn(actor)
    await rm(file('claude'), { recursive: true })
    await append(
      'claude',
      'null\n{"display":"모르는 모양"}\n' +
        row('claude', tab.conversation, '깨진 목록에서도 남는 말') +
        row('claude', tab.conversation, '너무 먼 앞날', 1e20) +
        '{"display":"반쯤 쓰다 만'
    )
    await work.learn(actor)
    assert.equal((await entries('깨진 목록에서도 남는 말')).length, 1)
    // Sessions of Codex come first, and their list failing must not keep Claude's from being read.
    await rm(file('codex'))
    await mkdir(file('codex'))
    await append('claude', '\n' + row('claude', tab.conversation, '다른 목록이 깨져도 남는 말'))
    await work.learn(actor)
    await rm(file('codex'), { recursive: true })
    assert.match(await journal(), /다른 목록이 깨져도 남는 말/)
    // The next request would be written behind the half line.
    await rm(file('claude'))
  })

  await t.test('M3: a long list is read far enough back', async () => {
    const tab = await open('codex', '긴 목록', '긴 목록의 첫 말')
    await typed('codex', tab.conversation, '한참 위에 있는 말')
    await typed('codex', randomUUID(), ...Array.from({ length: 200 }, () => '가'.repeat(1000)))
    await tab.done()
    await arrives('한참 위에 있는 말')
  })

  await t.test('M3: nothing from before Aibo had the session, or after it, is dug up', async () => {
    const tab = await open('claude', '닫는 탭', '닫기 전에 한 말')
    await append('claude', row('claude', tab.conversation, '예전에 밖에서 한 말', Date.now() - 60000))
    await report(tab.id, { alive: false, state: undefined })
    await arrives('닫기 전에 한 말')
    await pause(20)
    await typed('claude', tab.conversation, '닫은 뒤에 밖에서 한 말')
    await work.learn(actor)
    assert.doesNotMatch(await journal(), /예전에 밖|닫은 뒤에/)
    // It wakes up again, and what was said elsewhere in between stays there.
    await pause(2100)
    await owner.api('/api/desktop/terminal/' + p + '/main/' + tab.id)
    await typed('claude', tab.conversation, '다시 연 뒤에 한 말')
    await tab.turn()
    await tab.done()
    await arrives('다시 연 뒤에 한 말')
    assert.doesNotMatch(await journal(), /닫은 뒤에/)
  })

  await t.test('M3: leaving an agent in a shell does not lose its last words', async () => {
    const id = randomUUID()
    await show(id, 'shell')
    await owner.api('/api/desktop/terminal/' + p + '/main/' + id)
    await typed('codex', randomUUID(), '셸에서 손으로 시작한 말')
    await report(id, { state: 'working', app: 'codex' })
    await conversationOf(id)
    await report(id, { state: undefined })
    await arrives('셸에서 손으로 시작한 말')
  })

  await t.test('M7: only the one whose session it is gets its rows', async () => {
    const tab = await open('codex', '내 것', '나만의 세션에서 한 말')
    const other = { ...actor, user: { ...actor.user, id: randomUUID() } }
    await work.learn(other)
    assert.doesNotMatch(await journal(), /나만의 세션/)
    assert.equal(await memoryOf(ctx, other).day(localDay(new Date())), '')
    await tab.done()
    await arrives('나만의 세션에서 한 말')
  })

  await t.test('M3: a session from before this version begins with now', async () => {
    const [id, conversation, at] = [randomUUID(), randomUUID(), new Date().toISOString()]
    await typed('codex', conversation, '새 버전이 나오기 전에 한 말')
    const old = { id, userId: owner.userId, workspaceId: w, projectId: p, areaId: 'main' }
    const session = { ...old, agent: 'codex', conversation, used: true, startedAt: at, changedAt: at }
    await writeFile(join(data, 'sessions', id + '.json'), JSON.stringify(session))
    const next = restarted()
    await installWorkSessions(next)
    await workSessions(next)!.learn(actor)
    assert.doesNotMatch(await journal(), /새 버전이 나오기 전/)
  })

  await t.test('M3: after a restart Aibo’s task is still not my words', async () => {
    const task = '다시 켠 뒤에도 이 말은 아이보가 맡긴 말이에요.'
    const { id } = await work.start(actor, p, { agent: 'codex', title: '재시작', task })
    const conversation = randomUUID()
    await typed('codex', conversation, task, '재시작 전에 내가 덧붙인 말')
    await report(id, { state: 'working', app: 'codex' })
    await conversationOf(id)
    await work.settled()
    const next = restarted()
    await installWorkSessions(next)
    await workSessions(next)!.learn(actor)
    assert.match(await journal(), /내가 덧붙인 말/)
    assert.doesNotMatch(await journal(), /아이보가 맡긴 말/)
  })

  await t.test('M3: a taste I typed to Codex is a memory by the morning', async () => {
    const mine = '보고서는 결론부터 써 줘, 앞으로도 늘.'
    const { id } = await work.start(actor, p, {
      agent: 'codex',
      title: '보고서',
      task: '표는 언제나 마지막에 둬 줘.'
    })
    const conversation = randomUUID()
    await typed('codex', conversation, '표는 언제나 마지막에 둬 줘.')
    await report(id, { state: 'working', app: 'codex' })
    await conversationOf(id)
    // No turn has ended. The night itself looks before it reads the journal.
    await typed('codex', conversation, mine)
    await report(id, { state: 'working', app: 'codex' })
    await owner.api('/api/workspaces/' + w + '/arcadia/vault/dream', 'POST', {}, 200)
    await arrives(mine)
    const [name] = [(await entries(mine))[0].project]
    const { asked } = await aNight(memory, {
      today: localDay(new Date()),
      includeToday: true,
      projects: [{ id: p, name }],
      propose: (n) => ({
        save: [
          {
            title: '결론 먼저',
            kind: 'preference',
            body: '결론부터 쓴다.',
            seen: [n(mine)],
            quote: mine
          },
          {
            title: '표는 마지막',
            kind: 'decision',
            body: '표는 끝에.',
            seen: [n(mine)],
            quote: '표는 언제나 마지막에 둬 줘'
          }
        ]
      })
    })
    assert.match(asked[0], /“- 입력한 곳: …, “…””.+coding agent/)
    const pages = await memory.list()
    const page = pages.find((m) => m.title === '결론 먼저')!
    assert.deepEqual([page.guess, page.seen.some((s) => s.includes(mine))], [false, true])
    assert.ok(!pages.some((m) => m.title === '표는 마지막'))
  })
})
