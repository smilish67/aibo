import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test, type TestContext } from 'node:test'
import { door } from '../src/desktop/door.ts'
import { installPhone, phoneAccess } from '../src/desktop/phone.ts'
import { newSigner } from '../src/desktop/push.ts'
import { live } from './live.ts'
import { machine } from './stand-in-pc.ts'

const host = 'desk.example.invalid'
const login = 'someone@example.invalid'

// Exercise the real door on an ephemeral socket without changing the PC's private network.
async function desk(t: TestContext) {
  await machine(t)
  const { app, ctx, owner, db, origin } = await live(t, [installPhone])
  const phones = phoneAccess(ctx)!
  const entry = door(app, () => ({ host, login }))
  const port = await entry.open(0)
  t.after(() => entry.close())
  function visit(path: string, body?: object, cookie = '', method = body ? 'POST' : 'GET') {
    return new Promise<{ status: number; cookie: string; body: any }>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          signal: AbortSignal.timeout(5000),
          headers: {
            host,
            cookie,
            origin: 'https://' + host,
            'tailscale-user-login': login,
            ...(body && { 'content-type': 'application/json' })
          }
        },
        (res) => {
          let text = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => (text += chunk))
          res.on('error', reject)
          res.on('end', () =>
            resolve({
              status: res.statusCode!,
              cookie: res.headers['set-cookie']?.[0].split(';')[0] ?? '',
              body: text && JSON.parse(text)
            })
          )
        }
      )
      req.on('error', reject)
      req.end(body && JSON.stringify(body))
    })
  }
  const pair = (key: string) => visit('/api/phone/pair', { key })
  const remove = (id: string) => owner.api('/api/phone/devices/' + id, 'DELETE')
  const subscribe = async (name: string) => {
    const { cookie } = await pair(phones.newKey().key)
    const { phone } = (await visit('/api/phone', undefined, cookie)).body
    const subscribed = await visit(
      '/api/phone/push',
      {
        endpoint: 'https://web.push.apple.com/' + name,
        keys: { p256dh: newSigner().publicKey, auth: Buffer.alloc(16).toString('base64url') }
      },
      cookie,
      'PUT'
    )
    assert.equal(subscribed.status, 200)
    return { cookie, id: phone.id as string }
  }
  return { phones, visit, pair, remove, owner, db, origin, subscribe }
}

test('P2: two phones presenting one key together get exactly one sign-in', async (t) => {
  const { phones, pair, visit, remove, origin } = await desk(t)
  const { key } = phones.newKey()
  const direct = await fetch(origin + '/api/phone/pair', {
    method: 'POST',
    headers: { origin, 'tailscale-user-login': login, 'content-type': 'application/json' },
    body: JSON.stringify({ key })
  })
  await direct.text()
  assert.equal(direct.status, 403)
  const replies = await Promise.all([pair(key), pair(key)])
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 410])
  const { cookie } = replies.find((r) => r.status === 200)!
  const status = () => visit('/api/workspaces', undefined, cookie).then((r) => r.status)
  assert.equal(await status(), 200)
  const spare = await visit('/api/phone/key', {}, cookie)
  await remove((await phones.status()).phones[0].id)
  assert.equal(await status(), 401)
  assert.equal((await pair(spare.body.key)).status, 410)
})

test('P2: the pairing key and the request to join expire at the displayed instant', async (t) => {
  const { phones, pair, visit } = await desk(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { key, until } = phones.newKey()
  const { id } = (await visit('/api/phone/knock', {})).body
  now += 10 * 60000
  assert.equal((await visit('/api/phone/knock/again', { id })).status, 410)
  now = Date.parse(until)
  assert.equal((await pair(key)).status, 410)
})

test('P2: setting the clock back cannot revive a key already refused as expired', async (t) => {
  const { phones, pair } = await desk(t)
  const { key, until } = phones.newKey()
  let now = Date.parse(until) + 1
  t.mock.method(Date, 'now', () => now)
  assert.equal((await pair(key)).status, 410)
  now -= 60000
  assert.equal((await pair(key)).status, 410)
})

test('P2: approving the same knock twice cannot add two devices', async (t) => {
  const { phones, visit, owner, origin } = await desk(t)
  const { id, number } = (await visit('/api/phone/knock', {})).body
  const pickup = (id: string) => visit('/api/phone/knock/again', { id })
  assert.equal((await pickup(number)).status, 410)
  const approve = () =>
    fetch(origin + '/api/phone/knock/answer', {
      method: 'POST',
      headers: { origin, cookie: owner.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ id, allow: true })
    })
  const accepted = await Promise.all([approve(), approve()])
  for (const r of accepted) await r.text()
  assert.equal((await pickup(id)).status, 200)
  assert.equal((await pickup(id)).status, 410)
  assert.equal((await phones.status()).phones.length, 1)
})

test('P2: withdrawing a phone while its home screen signs in revokes both', async (t) => {
  const { phones, pair, visit, remove, db } = await desk(t)
  const { cookie } = await pair(phones.newKey().key)
  const id = (await phones.status()).phones[0].id
  const { key } = (await visit('/api/phone/key', {}, cookie)).body
  // Hold only the write that issues the new session, after the one-use key was accepted.
  let start!: () => void, resume!: () => void
  const started = new Promise<void>((resolve) => (start = resolve))
  const resumed = new Promise<void>((resolve) => (resume = resolve))
  const transaction = db.transaction.bind(db)
  t.mock.method(
    db,
    'transaction',
    async (job: Parameters<typeof transaction>[0]) => {
      start()
      await resumed
      return transaction(job)
    },
    { times: 1 }
  )
  const pending = pair(key)
  try {
    await Promise.race([started, pending])
    await remove(id)
  } finally {
    resume()
  }
  const result = await pending
  assert.equal((await visit('/api/workspaces', undefined, result.cookie)).status, 401)
  assert.equal((await phones.status()).phones.length, 0)
})

test('P2: an old browser loses notifications when its sign-in is retired', async (t) => {
  const { phones, pair, visit, owner, subscribe } = await desk(t)
  const { cookie, id } = await subscribe('browser')
  for (let i = 0; i < 6; i++) await pair(phones.newKey(id).key)
  assert.equal((await visit('/api/workspaces', undefined, cookie)).status, 401)
  let sent = 0
  t.mock.method(globalThis, 'fetch', async () => {
    sent++
    return new Response(null, { status: 201 })
  })
  await phones.notify(owner.userId, { title: '알림', body: '완료', tag: 'one', to: 'work/one' })
  assert.equal(sent, 0)
})

test('P2: withdrawing the second phone during delivery to the first cancels its notification', async (t) => {
  const { phones, owner, subscribe } = await desk(t)
  await subscribe('first')
  const second = await subscribe('second')
  const sent: string[] = []
  t.mock.method(globalThis, 'fetch', async (address: string) => {
    const path = new URL(address).pathname
    sent.push(path)
    if (path === '/first') await phones.remove(second.id)
    return new Response(null, { status: 201 })
  })
  await phones.notify(owner.userId, { title: '알림', body: '완료', tag: 'two', to: 'work/two' })
  assert.equal((await phones.status()).phones.length, 1)
  assert.deepEqual(sent, ['/first'])
})
