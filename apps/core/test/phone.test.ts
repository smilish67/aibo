import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test, type TestContext } from 'node:test'
import type { Tab } from '@aibo/protocol'
import { WebSocket } from 'ws'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { phoneAccess } from '../src/desktop/phone.ts'
import { installShell } from '../src/shell.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { windowProcess } from './stand-in-pc.ts'

const host = 'pc.tail1234.ts.net'
const login = 'someone@example.com'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until<T>(check: () => T | Promise<T>, what = 'it'): Promise<NonNullable<T>> {
  for (let i = 0; i < 160; i++) {
    const value = await check()
    if (value) return value
    await wait(50)
  }
  throw Error(what + ' never happened')
}
/** The person's private network, with other services of theirs on it. */
async function tailnet(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'aibo-phone-'))
  const file = join(root, 'serve.json')
  const others = {
    TCP: { 443: { HTTPS: true }, 2222: { TCPForward: '127.0.0.1:2222' } },
    Web: { [host + ':443']: { Handlers: { '/': { Proxy: 'http://127.0.0.1:8150' } } } }
  }
  const write = (more: object = {}) =>
    writeFile(file, JSON.stringify({ host, login, serve: others, ...more }))
  await write()
  const program = join(root, 'tailscale')
  const cli = JSON.stringify(join(import.meta.dirname, 'stand-in-tailscale.cjs'))
  const body = (await readFile(JSON.parse(cli), 'utf8')).replace('#!', '')
  await writeFile(program, '#!' + process.execPath + '\n' + body, { mode: 0o700 })
  const restore = await fakeAgent(root)
  process.env.AIBO_TAILSCALE = program
  t.after(async () => {
    restore()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  return { write, others, serve: async () => JSON.parse(await readFile(file, 'utf8')).serve }
}
type Reply = { status: number; body: any; headers: Record<string, string | string[] | undefined> }
/** What Tailscale Serve hands to the door when a phone asks for something. */
function phone(port: () => number, address: () => string) {
  let cookie = ''
  const say = (
    path: string,
    { method = 'GET', body, headers = {} }: { method?: string; body?: object; headers?: object } = {}
  ) =>
    new Promise<Reply>((resolve, reject) => {
      const req = request(
        {
          port: port(),
          host: '127.0.0.1',
          path,
          method,
          headers: {
            host: address(),
            'tailscale-user-login': login,
            'x-forwarded-for': '100.64.0.9',
            'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X)',
            ...(method === 'GET' ? {} : { origin: 'https://' + address() }),
            ...(body ? { 'content-type': 'application/json' } : {}),
            ...(cookie ? { cookie } : {}),
            ...headers
          }
        },
        (res) => {
          let text = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => (text += chunk))
          res.on('end', () => {
            const [set] = res.headers['set-cookie'] ?? []
            if (set) cookie = set.split(';')[0]
            let value: unknown = text
            try {
              value = JSON.parse(text)
            } catch {}
            resolve({ status: res.statusCode!, body: value, headers: res.headers })
          })
        }
      )
      req.once('error', reject)
      req.end(body && JSON.stringify(body))
    })
  return {
    say,
    post: (path: string, body: object = {}) => say(path, { method: 'POST', body }),
    get cookie() {
      return cookie
    },
    wear: (value: string) => void (cookie = value)
  }
}

test('the phone', { skip: process.platform === 'win32', timeout: 90000 }, async (t) => {
  const net = await tailnet(t)
  const pc = windowProcess()
  const { owner, project, p, w, base, ctx, origin, data } = await live(t, [
    async (c) => {
      c.app.decorate('pcTerminals', pc)
    },
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installShell,
    installAssistant
  ])
  const status = () => owner.api('/api/phone')
  const phones = phoneAccess(ctx)!
  let door = 0
  let address = ''
  const at = [() => door, () => address] as const
  const mine = phone(...at)

  await t.test('is off until the person turns it on, and says what is missing', async () => {
    assert.deepEqual(await status(), { on: false, stay: true, near: 0, phones: [], knocks: [] })
    const told = () => pc.of('phone').map((m: any) => m.stay)
    assert.deepEqual(told(), [false])
    await owner.api('/api/phone/key', 'POST', {}, 409)
    await net.write({ off: true })
    let now = await owner.api('/api/phone', 'PUT', { on: true })
    assert.equal(now.trouble, 'off')
    assert.equal(now.address, undefined)
    await net.write({ plain: true })
    now = await owner.api('/api/phone/retry', 'POST', {})
    assert.equal(now.trouble, 'https')
    await net.write()
    now = await owner.api('/api/phone/retry', 'POST', {})
    assert.equal(now.trouble, undefined)
    // The usual port belongs to something else of theirs. It stays as it was.
    address = now.address
    assert.equal(address, host + ':4443')
    const { TCP, Web } = await net.serve()
    assert.deepEqual(TCP[443], net.others.TCP[443])
    assert.deepEqual(Web[host + ':443'], net.others.Web[host + ':443'])
    door = Number(new URL(Web[address].Handlers['/'].Proxy).port)
    assert(door > 0)
    // One phone of theirs is on the network, and the app goes on for it without a window.
    assert.equal(now.near, 1)
    assert.equal(told().at(-1), true)
    assert.equal((await owner.api('/api/phone', 'PUT', { stay: false })).on, true)
    assert.equal(told().at(-1), false)
    assert.equal((await owner.api('/api/phone', 'PUT', { stay: true })).stay, true)
  })

  await t.test('lets in nobody but the person’s own devices, and those only with a key', async () => {
    const stranger = phone(...at)
    for (const headers of [
      { 'tailscale-user-login': 'other@example.com' },
      { 'tailscale-user-login': '' },
      { host: '127.0.0.1:' + door },
      { host: 'evil.example' }
    ])
      assert.equal((await stranger.say('/health', { headers })).status, 403)
    assert.equal((await stranger.say('/health')).status, 200)
    assert.equal((await stranger.say('/api/workspaces')).status, 401)
    // A window's sign-in does not work here, nor does what only programs of this PC may do.
    stranger.wear(owner.cookie)
    assert.equal((await stranger.say('/api/workspaces')).status, 401)
    for (const path of ['/api/companion/tools', '/api/companion/%74ools'])
      assert.equal((await stranger.post(path)).status, 403)
    assert.equal(
      (await stranger.post('/api/auth/login', { email: 'a@b.co', password: '12345678' })).status,
      403
    )
    // The same request at the PC's own address is not a phone, whatever it says.
    const forged = await fetch(origin + '/api/phone/pair', {
      method: 'POST',
      headers: { 'tailscale-user-login': login, 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'x'.repeat(20) })
    })
    assert.equal(forged.status, 403)
    assert.equal((await stranger.post('/api/phone/pair', { key: 'x'.repeat(20) })).status, 410)
  })

  await t.test(
    'comes in with a key of the PC once, and the app on its home screen with its own',
    async () => {
      const { key, url } = await owner.api('/api/phone/key', 'POST', {})
      assert.equal(url, 'https://' + address + '/mobile/?k=' + key)
      const elsewhere = await mine.say('/api/phone/pair', {
        method: 'POST',
        body: { key },
        headers: { origin: 'https://evil.example' }
      })
      assert.equal(elsewhere.status, 403)
      const paired = await mine.post('/api/phone/pair', { key })
      assert.equal(paired.status, 200)
      assert.match(
        String(paired.headers['set-cookie']),
        /HttpOnly; Secure; SameSite=Lax; Max-Age=31536000/
      )
      assert.equal((await phone(...at).post('/api/phone/pair', { key })).status, 410)
      assert.equal((await mine.say('/api/workspaces')).body[0].id, w)
      // It cannot open the door for others.
      assert.equal((await mine.say('/api/phone', { method: 'PUT', body: { on: false } })).status, 403)
      const own = (await mine.post('/api/phone/key')).body.key as string
      const app = phone(...at)
      assert.equal((await app.post('/api/phone/pair', { key: own })).status, 200)
      const now = await status()
      assert.equal(now.phones.length, 1)
      assert.equal(now.phones[0].name, 'iPhone')
      // No secret of a phone is kept in the clear.
      const kept = await readFile(join(data, 'phone.json'), 'utf8')
      for (const secret of [key, own, mine.cookie.split('=')[1]]) assert(!kept.includes(secret))
    }
  )

  await t.test('without a key shows a number, and the PC decides', async () => {
    const guest = phone(...at)
    const { id, number } = (await guest.post('/api/phone/knock')).body
    assert.match(number, /^\d{4}$/)
    assert.deepEqual((await guest.post('/api/phone/knock/again', { id })).body, { state: 'waiting' })
    const [knock] = (await status()).knocks
    assert.equal(knock.number, number)
    // It cannot answer for itself.
    assert.equal((await guest.post('/api/phone/knock/answer', { id, allow: true })).status, 403)
    assert.equal((await mine.post('/api/phone/knock/answer', { id, allow: true })).status, 403)
    const after = await owner.api('/api/phone/knock/answer', 'POST', { id, allow: true })
    assert.equal(after.knocks.length, 0)
    assert.equal(after.phones.length, 2)
    assert.deepEqual((await guest.post('/api/phone/knock/again', { id })).body, { state: 'ready' })
    assert.equal((await guest.say('/api/workspaces')).status, 200)
    // Taken off the list at the PC, it is out at once.
    const socket = new WebSocket('ws://127.0.0.1:' + door + '/api/ws?workspaceId=' + w, {
      headers: {
        host: address,
        'tailscale-user-login': login,
        cookie: guest.cookie,
        origin: 'https://' + address
      }
    })
    await new Promise((r) => socket.once('message', r))
    const gone = new Promise((r) => socket.once('close', r))
    const last = after.phones.at(-1).id
    assert.equal((await mine.say('/api/phone/devices/' + last, { method: 'DELETE' })).status, 403)
    await owner.api('/api/phone/devices/' + last, 'DELETE')
    await gone
    assert.equal((await guest.say('/api/workspaces')).status, 401)
    assert.equal((await status()).phones.length, 1)
  })

  await t.test('opens the phone app at any address', async () => {
    const root = await mine.say('/')
    assert.equal(root.status, 302)
    assert.equal(root.headers.location, '/mobile/')
    assert.equal((await fetch(origin + '/', { redirect: 'manual' })).status, 200)
  })

  const board: Tab = { id: 'board', title: '보드', kind: 'board' }
  await t.test('looks at a terminal of the PC and types into it', async () => {
    const id = randomUUID()
    const tab: Tab = { id, title: '터미널', kind: 'terminal', launch: { agent: 'shell' } }
    await mine.say(project + '/tabs', {
      method: 'PUT',
      body: { projectId: p, tabs: [board, tab], activeTabId: 'board' }
    })
    const url =
      'ws://127.0.0.1:' + door + base + '/sessions/' + id + '/live?cols=52&rows=30&project=' + p
    const headers = { host: address, 'tailscale-user-login': login, origin: 'https://' + address }
    // Neither a stranger nor another site in the phone's own browser.
    const signedIn = { ...headers, cookie: mine.cookie }
    for (const [status, sent] of [
      [401, headers],
      [403, { ...signedIn, origin: 'https://elsewhere.example' }],
      [403, { ...signedIn, origin: undefined }]
    ] as const) {
      const refused = new WebSocket(url, { headers: JSON.parse(JSON.stringify(sent)) })
      assert.equal(
        await new Promise((r) => refused.once('unexpected-response', (_q, res) => r(res.statusCode))),
        status
      )
      refused.once('error', () => {}).terminate()
    }
    const socket = new WebSocket(url, { headers: signedIn })
    const heard: any[] = []
    socket.on('message', (m) => heard.push(JSON.parse(String(m))))
    const [look] = (await until(() => pc.of('look').length && pc.of('look'), 'the look')) as any[]
    assert.equal(look.target.tabId, id)
    assert.deepEqual([look.cols, look.rows], [52, 30])
    assert(look.spec.file)
    await pc.receive({ viewer: look.viewer, event: { type: 'ready' } })
    await pc.receive({ viewer: look.viewer, event: { type: 'data', data: '$ ' } })
    await until(() => heard.length === 2)
    assert.deepEqual(heard[1], { type: 'data', data: '$ ' })
    socket.send(JSON.stringify({ write: 'ls\r' }))
    socket.send(JSON.stringify({ size: { cols: 60, rows: 20 } }))
    await until(() => pc.of('touch').length >= 2)
    const touched = pc.of('touch')
    assert.deepEqual(
      touched.map(({ op, viewer, ...rest }: any) => rest),
      [{ write: 'ls\r' }, { size: { cols: 60, rows: 20 } }]
    )
    // The PC takes it back.
    const closed = new Promise((r) => socket.once('close', r))
    await pc.receive({ viewer: look.viewer, event: { type: 'moved' } })
    await closed
    assert.deepEqual(heard.at(-1), { type: 'moved' })
  })

  const letters: { url: string }[] = []
  await t.test('is written to only while nobody looks', async () => {
    const real = globalThis.fetch
    mock.method(globalThis, 'fetch', (async (url: string, init: RequestInit) => {
      if (!String(url).startsWith('https://web.push.apple.com/')) return real(url, init)
      letters.push({ url: String(url) })
      return new Response(null, { status: url.endsWith('/old') ? 410 : 201 })
    }) as typeof fetch)
    t.after(() => mock.restoreAll())
    const { publicKey, notified } = (await mine.say('/api/phone')).body
    assert.equal(Buffer.from(publicKey, 'base64url').length, 65)
    assert.equal(notified, false)
    const keys = {
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg'
    }
    const subscribe = (endpoint: string) =>
      mine.say('/api/phone/push', { method: 'PUT', body: { endpoint, keys } })
    assert.equal((await subscribe('https://127.0.0.1/x')).status, 400)
    assert.equal((await subscribe('https://web.push.apple.com/new')).status, 200)
    const letter = { title: '세션', body: '확인이 필요해요', tag: 'a', to: 'work/1' }
    pc.answers.looking = true
    await phones.notify(owner.userId, letter)
    assert.equal(letters.length, 0)
    pc.answers.looking = false
    await mine.post('/api/phone/here', { visible: true })
    assert.equal((await status()).phones[0].here, true)
    await phones.notify(owner.userId, letter)
    assert.equal(letters.length, 0)
    await mine.post('/api/phone/here', { visible: false })
    await phones.notify(owner.userId, letter)
    assert.equal(letters.length, 1)
    // An address the phone gave up is forgotten.
    await subscribe('https://web.push.apple.com/old')
    await phones.notify(owner.userId, letter)
    assert.equal((await status()).phones[0].notified, false)
    await subscribe('https://web.push.apple.com/new')
    letters.length = 0
  })

  await t.test('shares one Aibo with the PC: what is asked there can be answered here', async () => {
    const frames: any[] = []
    const watching = request(
      {
        port: door,
        host: '127.0.0.1',
        path: project + '/companion/watch',
        headers: { host: address, 'tailscale-user-login': login, cookie: mine.cookie }
      },
      (res) => {
        res.setEncoding('utf8')
        res.on('data', (text: string) => {
          for (const line of text.split('\n')) if (line) frames.push(JSON.parse(line))
        })
      }
    )
    watching.end()
    await wait(300)
    const work = owner.api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      blockIds: [],
      prompt: JSON.stringify([
        ['say', '볼게요. '],
        ['permit', 'npm publish'],
        ['say', '끝났어요.']
      ])
    })
    const ask = await until(() => frames.find((f) => f.type === 'ask'), 'the question')
    assert.equal(ask.detail, 'npm publish')
    assert.equal(frames.find((f) => f.type === 'turn').mine, false)
    const [open] = (await mine.say(base + '/assistant/asks')).body
    assert.deepEqual([open.id, open.projectId], [ask.id, p])
    // Nobody looked for a moment, so the phone was told.
    await until(() => letters.length, 'the letter')
    // A phone that joins late sees the question as well.
    assert.equal((await mine.post(base + '/assistant/asks/' + ask.id, { answer: 'yes' })).status, 204)
    const { text } = await work
    assert.match(text, /끝났어요/)
    await until(() => frames.at(-1).type === 'over')
    assert(frames.some((f) => f.type === 'answered' && f.id === ask.id))
    assert(frames.some((f) => f.type === 'speak'))
    assert.match(frames.at(-1).text, /끝났어요/)
    assert.deepEqual((await mine.say(base + '/assistant/asks')).body, [])
    await until(() => letters.length === 2, 'the answer as a letter')
    watching.destroy()
  })

  await t.test('is answered where the PC sees it, once, however often it asks', async () => {
    const frames: any[] = []
    const watching = await fetch(origin + project + '/companion/watch', {
      headers: { cookie: owner.cookie, origin }
    })
    const reader = watching.body!.pipeThrough(new TextDecoderStream()).getReader()
    t.after(() => reader.cancel().catch(() => {}))
    const reading = (async () => {
      for (let rest = ''; ;) {
        const { value, done } = await reader.read()
        if (done) return
        const lines = (rest + value).split('\n')
        rest = lines.pop()!
        for (const line of lines) if (line) frames.push(JSON.parse(line))
      }
    })()
    const id = randomUUID()
    const said = {
      action: 'say',
      id,
      blockIds: [],
      prompt: JSON.stringify([
        ['wait', 400],
        ['permit', 'npm publish'],
        ['say', '여기 있어요.']
      ])
    }
    // It sleeps, wakes up and does not know whether it was heard.
    const all = await Promise.all([1, 2].map(() => mine.post(project + '/companion', said)))
    assert.deepEqual(
      all.map((r) => [r.status, r.body]),
      [
        [200, { ok: true }],
        [200, { ok: true }]
      ]
    )
    const ask = await until(() => frames.find((f) => f.type === 'ask'), 'the question')
    assert(frames.some((f) => f.type === 'changed' && f.at === 'asks'))
    // What the app itself wants to say waits while someone talks on the phone.
    await mine.post('/api/phone/here', { visible: true })
    pc.answers.looking = false
    const news = await owner.api(
      project + '/companion',
      'POST',
      { action: 'news', id: randomUUID() },
      409
    )
    assert.equal(news.code, 'conversation_busy')
    await mine.post(base + '/assistant/asks/' + ask.id, { answer: 'yes' })
    const over = await until(() => frames.find((f) => f.type === 'over'), 'the answer')
    assert.equal(over.id, id)
    assert.match(over.text, /여기 있어요/)
    assert.deepEqual(
      frames.filter((f) => f.type === 'turn').map((f) => [f.id, f.mine]),
      [[id, false]]
    )
    assert.deepEqual((await mine.post(project + '/companion', said)).body, { ok: true })
    await wait(300)
    assert.equal(frames.filter((f) => f.type === 'turn').length, 1)
    const saved = (await mine.say(project + '/conversation')).body
    assert.equal(saved.filter((x: { id: string }) => x.id === id).length, 1)
    await mine.post('/api/phone/here', { visible: false })
    await reader.cancel()
    await reading
  })

  await t.test('answers on the phone what may be read for a request of the PC', async () => {
    const room = await owner.api(base + '/channels', 'POST', {
      name: '연봉',
      kind: 'private',
      projectId: p
    })
    await owner.api(base + '/channels/' + room.id + '/messages', 'POST', {
      clientMsgId: randomUUID(),
      contentMd: '7%'
    })
    await mine.post('/api/phone/here', { visible: false })
    pc.answers.looking = false
    const written = letters.length
    const work = owner.api(project + '/instructions', 'POST', {
      id: randomUUID(),
      projectId: p,
      blockIds: [],
      prompt: JSON.stringify([
        ['read', { things: ['#연봉'] }],
        ['say', '읽었어요.']
      ])
    })
    const open = await until(
      async () => (await mine.say(base + '/assistant/asks')).body[0],
      'the question'
    )
    assert.deepEqual([open.kind, open.subject], ['read-access', '#연봉'])
    await until(() => letters.length > written, 'the letter')
    const done = await mine.post(base + '/assistant/read-access/' + open.id, { decision: 'once' })
    assert.equal(done.status, 200)
    assert.match((await work).text, /읽었어요/)
    assert.deepEqual((await mine.say(base + '/assistant/asks')).body, [])
  })

  await t.test('shows below a call of the PC what may be read, and takes the answer', async () => {
    const room = await owner.api(base + '/channels', 'POST', {
      name: '인사',
      kind: 'private',
      projectId: p
    })
    const path = base + '/channels/' + room.id + '/messages'
    const called = await owner.api(path, 'POST', {
      clientMsgId: randomUUID(),
      contentMd: '@아이보 정리해 줘'
    })
    const question = await until(
      async () => (await mine.say(base + '/messages/' + called.id)).body.answering?.question,
      'the question below the call'
    )
    assert.equal(question.type, 'read-access')
    await mine.post(base + '/assistant/read-access/' + question.id, { decision: 'skip' })
    await until(
      async () => !(await mine.say(base + '/messages/' + called.id)).body.answering,
      'the end of the call'
    )
  })

  await t.test('goes when the person turns it off, and leaves nothing behind', async () => {
    await owner.api('/api/phone', 'PUT', { on: false })
    await assert.rejects(mine.say('/health'))
    assert.deepEqual(await net.serve(), net.others)
    const again = await owner.api('/api/phone', 'PUT', { on: true })
    door = Number(new URL((await net.serve()).Web[again.address].Handlers['/'].Proxy).port)
    address = again.address
    // The phones it knows come back by themselves.
    assert.equal((await mine.say('/api/workspaces')).status, 200)
    await mine.say('/api/phone/devices/' + (await status()).phones[0].id, { method: 'DELETE' })
    assert.equal((await status()).phones.length, 0)
  })
})
