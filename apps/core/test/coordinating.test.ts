import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import type { WorkSession } from '../src/desktop/work-sessions.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

type Message = {
  op: string
  ask: number
  target?: { tabId: string }
  text?: string
  spec?: { cwd: string; args: string[] }
}

// Aibo splits a piece of work, gives the parts away, answers, looks and puts it together again. The
// repository is a real one. The agents are played by this test.
test(
  'several agents work on one project and nobody gets in the way of anybody',
  { skip: process.platform === 'win32', timeout: 90000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-together-'))
    const restore = await fakeAgent(root)
    const before = process.env.AIBO_WORK_ROOT
    process.env.AIBO_WORK_ROOT = join(root, 'Aibo')
    for (const name of ['claude', 'codex', 'gemini']) {
      await writeFile(join(root, 'bin', name), '#!/bin/sh\nexit 1\n')
      await chmod(join(root, 'bin', name), 0o755)
    }
    t.after(async () => {
      restore()
      if (before === undefined) delete process.env.AIBO_WORK_ROOT
      else process.env.AIBO_WORK_ROOT = before
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const asked: Message[] = []
    const pc = {
      receive: undefined as unknown as (message: object) => Promise<void>,
      send(message: Message) {
        asked.push(message)
        const about = {
          target: message.target,
          used: message.op === 'end',
          worked: message.op === 'end'
        }
        if (message.op === 'start') void pc.receive({ change: { ...about, alive: true } })
        if (message.op === 'end')
          void pc.receive({ change: { ...about, alive: false, exitCode: 0, stopped: true } })
        const value = { type: 'sent', read: '> ', start: 'waiting' }[message.op]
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
    const [{ folder }] = (await owner.api(project + '/areas')) as { folder: string }[]
    const git = (at: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=Mina', '-c', 'user.email=mina@example.invalid', ...args], {
        cwd: at,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      }).trimEnd()
    const said = async (...steps: [string, unknown][]) => {
      const { text } = await owner.api(project + '/instructions', 'POST', {
        id: randomUUID(),
        projectId: p,
        blockIds: [],
        prompt: JSON.stringify(steps)
      })
      return text as string
    }
    const ask = async (...steps: [string, unknown][]) =>
      (await said(...steps))
        .split('\n')
        .filter((row) => row.startsWith('{'))
        .map((row) => JSON.parse(row))
    const list = () => owner.api(base + '/sessions') as Promise<WorkSession[]>
    const one = async (id: string) => (await list()).find((s) => s.id === id)!
    const of = (op: string) => asked.filter((m) => m.op === op)
    const where = (id: string) => of('start').findLast((m) => m.target?.tabId === id)!.spec!.cwd
    const state = (id: string, change: object) =>
      pc.receive({
        change: {
          target: { projectId: p, areaId: 'main', tabId: id },
          alive: true,
          used: true,
          worked: true,
          app: 'claude-code',
          ...change
        }
      })
    async function until<T>(check: () => Promise<T | undefined | false>) {
      for (let i = 0; i < 200; i++) {
        const value = await check()
        if (value) return value
        await new Promise((r) => setTimeout(r, 25))
      }
      throw Error('It never came to that')
    }
    const there = (path: string) =>
      stat(path).then(
        () => true,
        () => false
      )
    async function news() {
      const res = await fetch(origin + project + '/companion', {
        method: 'POST',
        headers: { origin, cookie: owner.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'news', id: randomUUID() })
      })
      assert.equal(res.status, 200, await res.clone().text())
      const [{ text }] = await ask(['heard', 0])
      return JSON.parse(text) as string
    }
    const start = (title: string, more: object = {}) =>
      ask(['start_session', { title, task: title + '.', agent: 'claude', own_copy: true, ...more }])

    await t.test('without a repository there are no copies, and what to do is said', async () => {
      const [no] = await start('로그인 고치기')
      assert.equal(no.status, 'refused')
      assert.match(no.message, /^Nothing was started\..*not under Git.*set up Git yourself/)
      git(folder, 'init', '-q', '-b', 'main')
      const [empty] = await start('로그인 고치기')
      assert.match(empty.message, /^Nothing was started\..*a copy would be empty/)
      assert.deepEqual([(await list()).length, of('start').length], [0, 0])
      await writeFile(join(folder, 'login.ts'), 'old\n')
      await writeFile(join(folder, 'notes.md'), 'old\n')
      await writeFile(join(folder, '.gitignore'), '.env\n')
      git(folder, 'add', '--all')
      git(folder, 'commit', '-qm', 'first')
      await writeFile(join(folder, '.env'), 'KEY=1\n')
      await writeFile(join(folder, 'notes.md'), 'the person is writing\n')
    })

    let login = ''
    let alerts = ''
    let key = ''
    await t.test('each gets a copy of its own and knows what is not in it', async () => {
      const made = await owner.api(project + '/issues', 'POST', { title: '로그인이 두 번 뜨는 문제' })
      key = made.issueKey ?? made.key
      const [first] = await start('로그인 고치기', { issue: key.toLowerCase() })
      const [second] = await start('알림 설정 화면')
      login = first.data.id
      alerts = second.data.id
      assert.deepEqual(first.data.own_copy, {
        branch: 'aibo/' + login.slice(0, 8),
        lacks_what_the_user_has_not_committed: ['notes.md']
      })
      const text = of('start').find((m) => m.target?.tabId === login)!.text!
      assert.match(text, /^로그인 고치기\.\n\nYou work in a copy of the project that is yours alone/)
      assert.match(text, /not in your copy: \.env\..*\n\n.*not in your copy either: notes\.md\./)
      assert.notEqual(where(login), where(alerts))
      assert.equal(await readFile(join(where(login), 'notes.md'), 'utf8'), 'old\n')
      const about = await said(['read', { things: [key] }])
      assert.match(about, new RegExp(`Session: 로그인 고치기 \\(${login}\\), Claude Code`))
      const mine = await one(login)
      assert.deepEqual(mine.issue?.key, key)
      assert.deepEqual(mine.copy, { branch: 'aibo/' + login.slice(0, 8) })
      const [missing] = await start('없는 이슈', { issue: 'ZZ-99' })
      assert.match(missing.message, /^Nothing was started\. This project has no issue ZZ-99/)
      assert.equal((await list()).length, 2)
    })

    await t.test('what it made waits until it is brought in, and then its copy goes', async () => {
      await state(login, { state: 'working' })
      const [busy] = await ask(['bring_in', { id: login }])
      assert.match(busy.message, /still at work/)
      await writeFile(join(where(login), 'login.ts'), 'fixed\n')
      await state(login, { state: 'done', say: '로그인을 고쳤어요.' })
      await until(async () => (await one(login)).copy?.waits)
      const heard = await news()
      assert.match(
        heard,
        new RegExp('"issue":"' + key + '".*로그인을 고쳤어요.*"not_committed":\\["login.ts"\\]')
      )
      const [unfinished] = await ask(['bring_in', { id: login }])
      assert.match(unfinished.message, /^Nothing was brought in\..*not committed/)
      assert.deepEqual(unfinished.data.files, ['login.ts'])
      git(where(login), 'commit', '-qam', 'fix')
      const [seen] = await ask(['look_at_session', { id: login }])
      assert.deepEqual(seen.data.own_copy.changed, ['M login.ts'])

      const place = where(login)
      const [done] = await ask(['bring_in', { id: login }])
      assert.equal(done.status, 'result')
      assert.deepEqual(done.data.files, ['M login.ts'])
      assert.equal(await readFile(join(folder, 'login.ts'), 'utf8'), 'fixed\n')
      assert.equal(await readFile(join(folder, 'notes.md'), 'utf8'), 'the person is writing\n')
      assert.equal(git(folder, 'log', '--first-parent', '--format=%s'), key + ' 로그인 고치기\nfirst')
      // Its agent rests now, and nothing is left lying around.
      assert.equal(of('end').at(-1)?.target?.tabId, login)
      await until(async () => !(await there(place)) && !(await there(place + '~')))
      const now = await one(login)
      assert.deepEqual([now.alive, now.copy?.waits], [false, undefined])
    })

    await t.test('the same place changed twice is settled by the one who changed it last', async () => {
      const place = where(alerts)
      await writeFile(join(place, 'login.ts'), 'with alerts\n')
      git(place, 'commit', '-qam', 'alerts')
      await state(alerts, { state: 'done', say: '알림 화면을 만들었어요.' })
      const head = git(folder, 'rev-parse', 'HEAD')
      const [clash] = await ask(['bring_in', { id: alerts }])
      assert.equal(clash.status, 'refused')
      assert.match(clash.message, /Tell the session to merge main into its own branch/)
      assert.deepEqual(clash.data.files, ['login.ts'])
      assert.equal(git(folder, 'rev-parse', 'HEAD'), head)
      assert.equal(git(place, 'status', '--porcelain'), '')
      assert.throws(() => git(place, 'merge', '-q', 'main'))
      await writeFile(join(place, 'login.ts'), 'fixed, with alerts\n')
      git(place, 'commit', '-qam', 'both')
      const [done] = await ask(['bring_in', { id: alerts }])
      assert.equal(done.status, 'result')
      assert.equal(await readFile(join(folder, 'login.ts'), 'utf8'), 'fixed, with alerts\n')
    })

    await t.test('it goes out again at a word, and the work is still there', async () => {
      const [back] = await ask(['take_back', {}])
      assert.equal(back.status, 'result')
      assert.equal(await readFile(join(folder, 'login.ts'), 'utf8'), 'fixed\n')
      assert.equal(await readFile(join(folder, 'notes.md'), 'utf8'), 'the person is writing\n')
      assert.equal((await one(alerts)).copy?.waits, true)
      const now = (await ask(['echo', 'sessions'])).find((s) => s.id === alerts)
      assert.equal(now.not_in_the_project_yet, true)
      // The person can do it without Aibo, too.
      const done = await owner.api(base + '/sessions/' + alerts + '/bring', 'POST', {})
      const { merge, ...said } = done
      assert.deepEqual(said, { files: ['M login.ts'], behind: 0 })
      // The button belongs to this merge, and a second press finds nothing left of it.
      const undo = base + '/sessions/' + alerts + '/bring?merge=' + merge
      await owner.api(undo, 'DELETE', undefined, 204)
      assert.equal(await readFile(join(folder, 'login.ts'), 'utf8'), 'fixed\n')
      await owner.api(undo, 'DELETE', undefined, 409)
    })

    await t.test(
      'what stands in the way of that is said, and later it goes out all the same',
      async () => {
        const mine = () => writeFile(join(folder, 'login.ts'), 'the person\n')
        const res = await fetch(origin + project + '/instructions', {
          method: 'POST',
          headers: {
            origin,
            cookie: owner.cookie,
            'content-type': 'application/json',
            accept: 'application/x-ndjson'
          },
          body: JSON.stringify({
            id: randomUUID(),
            projectId: p,
            blockIds: [],
            prompt: JSON.stringify([['bring_in', { id: alerts }]])
          })
        })
        const frames = (await res.text()).split('\n').filter(Boolean)
        const way = frames.map((row) => JSON.parse(row)).findLast((f) => f.type === 'undo')
        await mine()
        const [no] = await ask(['take_back', {}])
        assert.equal(no.status, 'refused')
        assert.match(no.message, /^Nothing was changed\. The user has changes of their own/)
        assert.deepEqual(no.data, { files: ['login.ts'] })
        // The button beside Aibo says the same, and stays good for the next time.
        const undo = base + '/assistant/undo/' + way.id
        const { code, files } = await owner.api(undo, 'POST', {}, 409)
        assert.deepEqual([code, files], ['merge_in_the_way', ['login.ts']])
        git(folder, 'checkout', '--', 'login.ts')
        await owner.api(undo, 'POST', {}, 204)
        assert.equal(await readFile(join(folder, 'login.ts'), 'utf8'), 'fixed\n')
        assert.equal((await one(alerts)).copy?.waits, true)
        await owner.api(undo, 'POST', {}, 410)
      }
    )

    await t.test('taken from the list, its work is still kept', async () => {
      const place = where(alerts)
      await ask(['tell_session', { id: alerts, text: '색도 바꿔 줘.' }])
      assert.equal(await readFile(join(place, 'login.ts'), 'utf8'), 'fixed, with alerts\n')
      await state(alerts, { state: 'done' })
      await owner.api(base + '/sessions/' + alerts + '/end', 'POST', {})
      await until(async () => !(await one(alerts)).alive)
      assert.equal(await there(place), true)
      await owner.api(base + '/sessions/' + alerts, 'PATCH', { hidden: true })
      await until(async () => !git(folder, 'branch').includes('aibo/' + alerts.slice(0, 8)))
      assert.equal(await there(place), false)
      await owner.api(base + '/sessions/' + alerts, 'PATCH', { hidden: false })
      assert.equal((await one(alerts)).copy?.waits, true)
      const [done] = await ask(['bring_in', { id: alerts }])
      assert.deepEqual(done.data.files, ['M login.ts'])
      assert.equal(await readFile(join(folder, 'login.ts'), 'utf8'), 'fixed, with alerts\n')
    })

    await t.test('a session that rested goes on in the same place', async () => {
      const place = where(login)
      await state(login, { alive: false, exitCode: 0 })
      const [told] = await ask(['tell_session', { id: login, text: '문서도 고쳐 줘.' }])
      assert.equal(told.status, 'result')
      assert.equal(where(login), place)
      assert.equal(await readFile(join(place, 'login.ts'), 'utf8'), 'fixed, with alerts\n')
    })

    await t.test('work stays in the list, also when its agent cannot go on with it', async () => {
      const [{ data }] = await start('색 고르기', { agent: 'gemini' })
      const place = where(data.id)
      await state(data.id, { state: 'working', app: 'gemini' })
      await writeFile(join(place, 'colours.md'), 'coral\n')
      git(place, 'add', '--all')
      git(place, 'commit', '-qm', 'colours')
      await state(data.id, { alive: false, exitCode: 0 })
      await until(async () => (await one(data.id))?.copy?.waits)
      // Somebody tidied up by hand. What was committed is still there.
      await rm(place, { recursive: true })
      const [seen] = await ask(['look_at_session', { id: data.id }])
      assert.deepEqual(seen.data.own_copy.changed, ['A colours.md'])
      const [done] = await ask(['bring_in', { id: data.id }])
      assert.deepEqual(done.data.files, ['A colours.md'])
      await until(async () => !(await one(data.id)))
    })

    await t.test('more than eight at once are not started', async () => {
      const known = new Set((await list()).map((s) => s.id))
      for (let i = 0; i < 9; i++) await start('일 ' + i, { own_copy: false })
      const more = (await list()).filter((s) => !known.has(s.id))
      assert.ok(more.length < 9)
      const [no] = await start('하나 더')
      assert.match(no.message, /^Nothing was started\. 8 of your sessions are at work already/)
      const [beside] = more
      await state(beside.id, { state: 'done' })
      await state(more[1].id, { state: 'done' })
      const [last] = await start('같은 폴더', { own_copy: false })
      assert.ok(last.data.at_work_in_the_same_folder.includes(more[2].title))
    })
  }
)
