import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Tab } from '@aibo/protocol'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import type { WorkSession } from '../src/desktop/work-sessions.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

type Message = {
  op: string
  ask: number
  target?: { tabId: string }
  text?: string
  title?: string
  spec?: { args: string[] }
}
type Frame = { type: string; text?: string; tabId?: string; session?: true; result?: { text: string } }

test(
  'Aibo gives work away and speaks up on its own',
  { skip: process.platform === 'win32', timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-give-'))
    const restore = await fakeAgent(root)
    for (const name of ['claude', 'codex']) {
      await writeFile(join(root, 'bin', name), '#!/bin/sh\nexit 1\n')
      await chmod(join(root, 'bin', name), 0o755)
    }
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const asked: Message[] = []
    const pc = {
      screen: '3개의 시험 통과\n> ',
      receive: undefined as unknown as (message: object) => Promise<void>,
      send(message: Message) {
        asked.push(message)
        const value = { type: 'sent', read: pc.screen, start: 'waiting' }[message.op]
        if (message.op === 'start')
          void pc.receive({
            change: { target: message.target, alive: true, used: false, worked: false }
          })
        if (message.ask) queueMicrotask(() => void pc.receive({ reply: message.ask, value }))
      }
    }
    const { owner, project, base, p, origin } = await live(t, [
      async (c) => void c.app.decorate('pcTerminals', pc),
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])
    const ask = async (...steps: [string, unknown][]) =>
      (
        await owner.api(project + '/instructions', 'POST', {
          id: randomUUID(),
          projectId: p,
          blockIds: [],
          prompt: JSON.stringify(steps)
        })
      ).text as string
    const answers = (text: string) =>
      text
        .split('\n')
        .filter((row) => row.startsWith('{'))
        .map((row) => JSON.parse(row))
    const list = () => owner.api(base + '/sessions') as Promise<WorkSession[]>
    const of = (op: string) => asked.filter((m) => m.op === op)
    const state = (id: string, change: object) =>
      pc.receive({
        change: {
          target: { projectId: p, areaId: 'main', tabId: id },
          alive: true,
          used: true,
          worked: true,
          app: 'codex',
          ...change
        }
      })
    async function news(...expected: number[]) {
      const id = randomUUID()
      const res = await fetch(origin + project + '/companion', {
        method: 'POST',
        headers: {
          origin,
          cookie: owner.cookie,
          accept: 'application/x-ndjson',
          'content-type': 'application/json'
        },
        body: JSON.stringify({ action: 'news', id })
      })
      assert.ok(expected.includes(res.status))
      const text = await res.text()
      if (res.status !== 200) return []
      return text
        .trim()
        .split('\n')
        .map((row) => JSON.parse(row) as Frame)
    }

    let id = ''
    await t.test('a longer piece of work gets an agent of its own', async () => {
      const said = await ask([
        'start_session',
        { title: '시험 고치기', task: '실패하는 시험을 고쳐 줘.', agent: 'codex' }
      ])
      const [started] = answers(said)
      assert.equal(started.status, 'result')
      ;[{ id }] = await list()
      assert.equal(started.data.id, id)
      // An answer of Aibo reaches it only when it asks in words, so it is told to.
      assert.match(
        of('start').at(-1)!.text!,
        /^실패하는 시험을 고쳐 줘\.\n\nIf something has to be decided/
      )
      await state(id, { state: 'working' })
      const [missing] = answers(
        await ask(['start_session', { title: '다른 일', task: '해 줘', agent: 'gemini' }])
      )
      assert.match(missing.message, /Installed: AGY, Codex, Claude Code/)
      assert.equal((await list()).length, 1)
      // Aibo knows at every turn what is going on, without asking.
      const [now] = answers(await ask(['echo', 'sessions']))
      assert.deepEqual(now, {
        id,
        name: '시험 고치기',
        tool: 'Codex',
        state: 'working',
        given_by_you: true
      })
    })

    await t.test('it works on the model somebody names, or nothing is started', async () => {
      const [helium, opus, unknown, unclear] = answers(
        await ask(
          ['start_session', { title: '빠른 일', task: '해 줘', model: 'helium' }],
          ['start_session', { title: '어려운 일', task: '해 줘', agent: 'claude', model: 'opus' }],
          ['start_session', { title: '없는 모델', task: '해 줘', agent: 'agy', model: 'banana' }],
          ['start_session', { title: '두 모델', task: '해 줘', agent: 'agy', model: 'neon' }]
        )
      )
      assert.deepEqual([helium.data.tool, helium.data.model], ['AGY', 'Gemini Helium (High)'])
      // Claude Code keeps no list, so the name goes on as it was said.
      assert.deepEqual([opus.data.tool, opus.data.model], ['Claude Code', 'opus'])
      assert.deepEqual(
        of('start')
          .slice(-2)
          .map((m) => m.spec!.args.slice(-2)),
        [
          ['--model', 'gemini-helium-high'],
          ['--model', 'opus']
        ]
      )
      assert.deepEqual([unknown.status, unclear.status], ['refused', 'refused'])
      assert.match(unknown.message, /^Nothing was started\. .*Gemini Helium \(High\)/)
      assert.match(unclear.message, /^Nothing was started\. .*Gemini Neon \(High\).*Gemini Neon \(Low\)/)
      assert.equal((await list()).length, 3)
      for (const one of [helium, opus]) {
        await owner.api(base + '/sessions/' + one.data.id + '/end', 'POST', {})
        await state(one.data.id, { alive: false, used: false, worked: false, exitCode: 0 })
      }
      assert.deepEqual(
        (await list()).map((s) => s.id),
        [id]
      )
    })

    await t.test('it says that it is done, once, and nobody is quoted as having asked', async () => {
      assert.deepEqual(await news(404), [])
      await state(id, { state: 'done', say: '다 고쳤어요.' })
      assert.equal((await list())[0].news, 'done')
      assert.deepEqual(
        [of('notice').at(-1)?.title, of('notice').at(-1)?.target?.tabId],
        ['시험 고치기', id]
      )
      // Two windows ask at once. Whichever Core hears first says it, the other stays silent.
      const both = await Promise.all([news(200, 404), news(200, 404)])
      const [first] = both.filter((frames) => frames.length)
      assert.equal(both.filter((frames) => frames.length).length, 1)
      const spoken = first.filter((f) => f.type === 'speak').map((f) => f.text)
      assert.deepEqual(spoken, ['소식을 들었어요.'])
      const result = first.at(-1)!.result!.text
      assert.equal(result, '소식을 들었어요.')
      assert.equal((await list())[0].news, undefined)
      const rows = (await owner.api(project + '/conversation')) as { prompt?: string; text?: string }[]
      assert.deepEqual([rows.at(-1)?.prompt, rows.at(-1)?.text], ['', '소식을 들었어요.'])
      const heard = JSON.parse(answers(await ask(['heard', 0]))[0].text)
      assert.match(heard, /^There is news from a session you handed work to/)
      assert.match(heard, /has stopped working.*다 고쳤어요\..*3개의 시험 통과/)
    })

    await t.test('it looks, speaks to it and shows it, but never answers for the person', async () => {
      const [seen, told] = answers(
        await ask(['look_at_session', { id }], ['tell_session', { id, text: '문서도 고쳐 줘.' }])
      )
      assert.equal(seen.data.screen, pc.screen)
      assert.equal(told.status, 'result')
      assert.equal(of('type').at(-1)?.text, '문서도 고쳐 줘.')
      await state(id, { state: 'working' })
      await state(id, { state: 'blocked', kind: 'permission', say: 'rm을 실행해도 되나요?' })
      assert.equal((await list())[0].news, 'blocked')
      const before = of('type').length
      const [refused] = answers(await ask(['tell_session', { id, text: 'y' }]))
      assert.equal(refused.status, 'refused')
      assert.equal(of('type').length, before)
      // The person has answered already, so there is nothing left to say.
      await state(id, { state: 'working' })
      assert.equal((await list())[0].news, undefined)
      // Codex left by hand. Where its conversation is was never found, so it is gone from the list.
      await state(id, { alive: false, exitCode: 0 })
      assert.deepEqual(await list(), [])
    })

    await t.test('a session is shown by its id, in the project it belongs to', async () => {
      const [{ id: session }] = answers(
        await ask(['start_session', { title: '보여 줄 일', task: '해 줘', agent: 'claude' }])
      ).map((one) => one.data)
      await state(session, { state: 'working', app: 'claude-code' })
      const { frames, said } = await asking({ origin, project, owner, base, p })([
        ['open', { thing: session }]
      ])
      assert.equal(said[0].status, 'displayed')
      assert.deepEqual(
        frames.filter((f) => f.type === 'tab').map((f) => f.tabId),
        [session]
      )
      const other = await owner.api(base + '/projects', 'POST', { name: '정원', keyPrefix: 'GD' })
      const elsewhere = await asking({
        origin,
        project: base + '/projects/' + other.id,
        owner,
        base,
        p: other.id
      })([['open', { thing: session }]])
      assert.match(elsewhere.said[0].message, /another project/)
      await owner.api(base + '/sessions/' + session + '/end', 'POST', {})
    })

    await t.test('what the app cut off is told next time, what the person ended is not', async () => {
      const start = async (title: string) =>
        answers(await ask(['start_session', { title, task: '해 줘', agent: 'claude' }]))[0].data.id
      const [cut, ended] = [await start('잘린 일'), await start('끝낸 일')]
      for (const one of [cut, ended]) await state(one, { state: 'working', app: 'claude-code' })
      await owner.api(base + '/sessions/' + ended + '/end', 'POST', {})
      for (const one of [cut, ended]) await state(one, { alive: false, exitCode: 0, stopped: true })
      const by = Object.fromEntries((await list()).map((s) => [s.id, s.news]))
      assert.deepEqual([by[cut], by[ended]], ['ended', undefined])
    })

    await t.test('what it was asked for in a channel is told there as well', async () => {
      const { id: room } = await owner.api(base + '/channels', 'POST', { name: '개발', projectId: p })
      const path = base + '/channels/' + room + '/messages'
      const steps = [
        ['open', { thing: 'issues' }],
        ['start_session', { title: '불러서 맡긴 일', task: '해 줘', agent: 'claude' }]
      ]
      const contentMd = '@아이보 ' + JSON.stringify(steps)
      const called = await owner.api(path, 'POST', { clientMsgId: randomUUID(), contentMd })
      let answer: { contentMd: string } | undefined
      for (let i = 0; i < 200 && !answer; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        ;[answer] = await owner.api(path + '?parentMessageId=' + called.id)
      }
      const [started] = answers(answer!.contentMd)
      assert.match(started.message, /and then you write here again/)
      const { id: given } = started.data
      const kept = (await list()).find((s) => s.id === given)!
      assert.deepEqual(kept.from, { id: called.id, room: '#개발' })

      await state(given, { state: 'done', app: 'claude-code', say: '다 했어요.' })
      await news(200)
      const heard = JSON.parse(answers(await ask(['heard', 0]))[0].text)
      assert.ok(heard.includes(`"called_from":"message ${called.id} in #개발"`))
      assert.match(heard, /there they wait for it as well.*reply_to/)
      await owner.api(base + '/sessions/' + given + '/end', 'POST', {})
    })

    await t.test('an open terminal can be read but gets no words', async () => {
      const tab: Tab = { id: randomUUID(), title: '셸', kind: 'terminal', launch: { agent: 'shell' } }
      await owner.api(project + '/tabs', 'PUT', {
        projectId: p,
        tabs: [{ id: 'board', title: '보드', kind: 'board' }, tab],
        activeTabId: tab.id
      })
      await owner.api('/api/desktop/terminal/' + p + '/main/' + tab.id)
      await state(tab.id, { app: undefined, worked: false })
      const now = answers(await ask(['echo', 'sessions'])).find((s) => s.id === tab.id)
      assert.deepEqual([now.tool, now.user_is_watching], ['터미널', true])
      const before = of('type').length
      const [seen, refused] = answers(
        await ask(
          ['look_at_session', { id: tab.id }],
          ['tell_session', { id: tab.id, text: 'rm -rf ~' }]
        )
      )
      assert.deepEqual([seen.status, refused.status], ['result', 'refused'])
      assert.equal(of('type').length, before)
    })
  }
)
