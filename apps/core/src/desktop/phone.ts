import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { chmod, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Context } from '../contract.ts'
import { digest, startSession } from '../security/identity.ts'
import { door, viaPhone } from './door.ts'
import { embedded } from './host.ts'
import { newSigner, post, Signer, Subscription, type Letter } from './push.ts'
import { network, NoNetwork, share, unshare, type Trouble } from './tailscale.ts'

// The phone app of someone's own PC. A phone comes in over the person's private network
// (door.ts), and only with a key the PC gave it once. What it may do then is what the person may
// do at the PC, so a phone is let in as carefully as someone at the keyboard.
const Phone = z.object({
  id: Id,
  name: z.string().max(60),
  /** The page in the browser and the app on the home screen sign in separately. */
  sessions: z.array(Id).max(12),
  push: z.array(Subscription.extend({ session: Id })).default([]),
  addedAt: z.string(),
  seenAt: z.string()
})
type Phone = z.infer<typeof Phone>
const Kept = z.object({
  on: z.boolean().default(false),
  /** Aibo goes on for the phone when its window is closed, and the PC does not fall asleep. */
  stay: z.boolean().default(true),
  /** The address on this PC and the one on the private network. */
  door: z.number().int().optional(),
  port: z.number().int().optional(),
  host: z.string().optional(),
  signer: Signer.optional(),
  phones: z.array(Phone).default([])
})
type Kept = z.infer<typeof Kept>
const year = 365 * 86400
const cookie = (token: string) =>
  'aibo_session=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=' + (token ? year : 0)
const model = (agent = '') =>
  /iPhone/.test(agent)
    ? 'iPhone'
    : /iPad/.test(agent)
      ? 'iPad'
      : /Android/.test(agent)
        ? 'Android'
        : tr('Browser')
const Knock = z.object({ id: z.string() })

export type PhoneLetter = Omit<Letter, 'badge'>
export type PhoneAccess = Awaited<ReturnType<typeof build>>
const installed = new WeakMap<Context['app'], PhoneAccess>()
/** Absent on a server that is not someone's own PC. */
export const phoneAccess = (ctx: Pick<Context, 'app'>) => installed.get(ctx.app)

async function build(ctx: Context) {
  const { app, db, dataRoot } = ctx
  const path = join(dataRoot, 'phone.json')
  let kept: Kept = Kept.parse({})
  const text = await readFile(path, 'utf8').catch(() => '')
  if (text)
    try {
      kept = Kept.parse(JSON.parse(text))
    } catch {
      // Without its list no phone gets in. They are added again at the PC.
    }
  let writing: Promise<unknown> = Promise.resolve()
  function save() {
    const next = JSON.stringify(kept)
    writing = writing.then(async () => {
      const tmp = path + '.' + randomUUID()
      await writeFile(tmp, next, { mode: 0o600 })
      await chmod(tmp, 0o600)
      await rename(tmp, path)
    })
    writing = writing.catch(() => {})
    return writing
  }

  const hooks = {
    /** Someone is at the PC with Aibo in front of them. */
    atPc: async () => false,
    /** What waits for the person, counted where it waits. */
    waiting: [] as Array<(userId: string) => number>
  }
  let login: string | undefined
  /** Phones in the same private network. Without one an address is of no use yet. */
  let near = 0
  let trouble: Trouble | undefined
  let opened: number | undefined
  let working: Promise<unknown> = Promise.resolve()
  let again: NodeJS.Timeout | undefined
  let closing = false
  const address = () =>
    kept.host && kept.port ? kept.host + (kept.port === 443 ? '' : ':' + kept.port) : undefined
  const entrance = door(app, () =>
    kept.on && login && address() ? { host: address()!, login } : undefined
  )
  async function enter() {
    clearTimeout(again)
    try {
      const now = await network()
      opened ??= await entrance.open(kept.door ?? 4318).catch(() => entrance.open(0))
      const port = await share(opened, kept.port)
      login = now.login
      near = now.phones
      trouble = undefined
      if (kept.host !== now.host || kept.port !== port || kept.door !== opened) {
        Object.assign(kept, { host: now.host, port, door: opened })
        await save()
      }
    } catch (error) {
      trouble = error instanceof NoNetwork ? error.trouble : 'failed'
    }
    // The network may not be up yet when the PC starts, and may change its name later.
    if (kept.on && !closing) (again = setTimeout(refresh, trouble ? 20000 : 600000)).unref()
  }
  async function leave() {
    clearTimeout(again)
    login = trouble = undefined
    if (opened && kept.port) await unshare(opened, kept.port).catch(() => {})
    opened = undefined
    await entrance.close()
  }
  function refresh() {
    working = working.then(() => (kept.on && !closing ? enter() : undefined)).catch(() => {})
    return working
  }

  // Keys are used once. One made by a phone is for the same phone: the app on its home screen.
  const keys = new Map<string, { until: number; phone?: string; uses: number }>()
  const knocks = new Map<
    string,
    { name: string; number: string; until: number; token?: string; let?: boolean }
  >()
  function tidy() {
    const now = Date.now()
    for (const [id, key] of keys) if (key.until <= now) keys.delete(id)
    for (const [id, knock] of knocks) if (knock.until <= now) knocks.delete(id)
  }
  function newKey(phone?: string, uses = 1, hours = phone ? 24 : 0.5) {
    tidy()
    while (keys.size > 60) keys.delete(keys.keys().next().value!)
    const key = randomBytes(15).toString('base64url')
    const until = Date.now() + hours * 3600000
    keys.set(digest(key), { until, uses, ...(phone ? { phone } : {}) })
    return {
      key,
      until: new Date(until).toISOString(),
      url: 'https://' + address() + '/mobile/?k=' + key
    }
  }
  async function owner() {
    const row = await db.one<{ id: string }>(sql`SELECT id FROM users ORDER BY created_at,id LIMIT 1`)
    return row?.id ?? fail(409, 'pc_not_ready')
  }
  async function admit(name: string, to?: string) {
    const userId = await owner()
    const { token, deviceId } = await db.transaction((tx) => startSession(tx, userId, year))
    const now = new Date().toISOString()
    const known = kept.phones.find((p) => p.id === to)
    if (to && !known) {
      // It was taken out while its home screen was signing in.
      await signOut(deviceId)
      fail(410, 'key_used')
    }
    if (known) {
      known.sessions.push(deviceId)
      known.seenAt = now
      // Years of opening the browser page anew must not pile up.
      const old = known.sessions.splice(0, known.sessions.length - 6)
      known.push = known.push.filter((p) => !old.includes(p.session))
      for (const session of old) await signOut(session)
    } else
      kept.phones.push({
        id: randomUUID(),
        name,
        sessions: [deviceId],
        push: [],
        addedAt: now,
        seenAt: now
      })
    await save()
    return token
  }
  async function signOut(session: string) {
    await db.rows(sql`DELETE FROM auth_sessions WHERE device_id=${session}`)
    revoke(session)
  }
  let revoke: (deviceId: string) => void = () => {}
  const phoneOf = (deviceId: string) => kept.phones.find((p) => p.sessions.includes(deviceId))
  async function remove(id: string) {
    const phone = kept.phones.find((p) => p.id === id)
    if (!phone) fail(404, 'unknown_phone')
    kept.phones = kept.phones.filter((p) => p !== phone)
    for (const [hash, key] of keys) if (key.phone === id) keys.delete(hash)
    for (const session of phone.sessions) await signOut(session)
    await save()
  }

  // A phone says when someone looks at it, and again every half minute.
  const looking = new Map<string, number>()
  const seen = (deviceId: string) => Date.now() - (looking.get(deviceId) ?? 0) < 45000
  let sending: Promise<unknown> = Promise.resolve()
  async function deliver(userId: string, letter: PhoneLetter) {
    if (!kept.signer || !kept.phones.some((p) => p.push.length)) return
    // Whoever has Aibo in front of them, here or on a phone, sees and hears it there.
    if (self.present() || (await hooks.atPc())) return
    const badge = hooks.waiting.reduce((sum, count) => sum + count(userId), 0)
    const cut = (text: string, most: number) => {
      const line = text.replace(/\s+/gu, ' ').trim()
      return line.length > most ? line.slice(0, most - 1).trimEnd() + '…' : line
    }
    const short = { ...letter, title: cut(letter.title, 80), body: cut(letter.body, 300), badge }
    let changed = false
    for (const phone of [...kept.phones])
      for (const to of [...phone.push]) {
        // Sending takes a while. Whoever was taken out meanwhile hears nothing more.
        if (!kept.phones.includes(phone) || !phone.push.includes(to)) continue
        if ((await post(to, short, kept.signer).catch(() => 'failed')) === 'gone') {
          phone.push = phone.push.filter((x) => x !== to)
          changed = true
        }
      }
    if (changed) await save()
  }

  // The process with the windows decides what happens when the last one is closed.
  const pc = app.hasDecorator('pcTerminals')
    ? app.getDecorator<{ send(message: object): void }>('pcTerminals')
    : undefined
  const tellPc = () => pc?.send({ op: 'phone', stay: kept.on && kept.stay })

  const self = {
    hooks,
    get on() {
      return kept.on
    },
    onRevoke: (tell: typeof revoke) => void (revoke = tell),
    /** Sign-ins of phones. The PC's own ones come and go without them. */
    sessions: () => kept.phones.flatMap((p) => p.sessions),
    knows: (deviceId: string) => !!phoneOf(deviceId),
    /** Someone looks at Aibo on a phone right now. */
    present: () => kept.phones.some((p) => p.sessions.some(seen)),
    address,
    newKey,
    async start() {
      tellPc()
      if (kept.on) void refresh()
    },
    async turn({ on = kept.on, stay = kept.stay }: { on?: boolean; stay?: boolean }) {
      const same = on === kept.on
      Object.assign(kept, { on, stay })
      kept.signer ??= newSigner()
      await save()
      tellPc()
      if (same) return
      if (!on) {
        working = working.then(leave).catch(() => {})
        looking.clear()
      } else void refresh()
      await working
    },
    /** For a person who is looking at neither. */
    notify(userId: string, letter: PhoneLetter) {
      sending = sending.then(() => deliver(userId, letter)).catch(() => {})
      return sending
    },
    async status() {
      tidy()
      return {
        on: kept.on,
        stay: kept.stay,
        trouble,
        address: login ? address() : undefined,
        near,
        phones: kept.phones.map((p) => ({
          id: p.id,
          name: p.name,
          addedAt: p.addedAt,
          seenAt: p.seenAt,
          here: p.sessions.some(seen),
          notified: !!p.push.length
        })),
        knocks: [...knocks].flatMap(([id, { name, number, let: allowed }]) =>
          allowed ? [] : [{ id, name, number }]
        )
      }
    },
    refresh,
    async close() {
      closing = true
      await working
      await leave()
      await sending
      await writing
    },
    admit,
    remove,
    phoneOf,
    keys,
    knocks,
    looking,
    save,
    signer: () => (kept.signer ??= newSigner())
  }
  return self
}

export async function installPhone(ctx: Context) {
  const { app, db } = ctx
  if (!embedded()) return
  const phones = await build(ctx)
  installed.set(app, phones)
  // The guard of the PC app lets nobody in without the window's key, except whom the door let in.
  app.decorate('viaPhone', viaPhone)
  app.addHook('onReady', async () => phones.start())
  app.addHook('preClose', async () => phones.close())

  // At the PC: the first account, in the app's own window.
  async function person(req: FastifyRequest) {
    const { user, deviceId } = await ctx.security.principal(req)
    const first = await db.one<{ id: string }>(sql`SELECT id FROM users ORDER BY created_at,id LIMIT 1`)
    if (first?.id !== user.id) fail(403, 'operator_only')
    return { user, deviceId }
  }
  const atPc = async (req: FastifyRequest) => {
    if (viaPhone(req.raw)) fail(403, 'pc_only')
    return person(req)
  }
  const onPhone = async (req: FastifyRequest) => {
    if (!viaPhone(req.raw)) fail(403, 'phone_only')
    const { deviceId } = await person(req)
    return { deviceId, phone: phones.phoneOf(deviceId) ?? fail(401, 'unauthenticated') }
  }
  const root = '/api/phone'
  // Programs of this PC and the way in with a password are no business of a phone.
  const closed = new Set([
    '/api/companion/tools',
    '/api/desktop/terminal/:project/:area/:tab',
    '/api/auth/login',
    '/api/auth/register'
  ])
  app.addHook('onRequest', async (req) => {
    if (viaPhone(req.raw) && closed.has(req.routeOptions.url ?? '')) fail(403, 'pc_only')
  })
  app.get('/mobile/open', async (_req, reply) => reply.redirect('/mobile/'))

  app.get(root, async (req) => {
    if (!viaPhone(req.raw)) {
      await atPc(req)
      return phones.status()
    }
    const { phone, deviceId } = await onPhone(req)
    return {
      phone: { id: phone.id, name: phone.name },
      publicKey: phones.signer().publicKey,
      notified: phone.push.some((p) => p.session === deviceId)
    }
  })
  app.put(root, async (req) => {
    await atPc(req)
    await phones.turn(
      z.strictObject({ on: z.boolean().optional(), stay: z.boolean().optional() }).parse(req.body)
    )
    return phones.status()
  })
  app.post(root + '/retry', async (req) => {
    await atPc(req)
    await phones.refresh()
    return phones.status()
  })
  app.post(root + '/key', async (req) => {
    if (viaPhone(req.raw)) return phones.newKey((await onPhone(req)).phone.id)
    await atPc(req)
    if (!phones.on || !phones.address()) fail(409, 'phone_off')
    return phones.newKey()
  })
  app.delete(root + '/devices/:id', async (req, reply) => {
    const { id } = z.object({ id: z.string().max(64) }).parse(req.params)
    if (!viaPhone(req.raw)) await atPc(req)
    // A phone can only take itself out.
    else if ((await onPhone(req)).phone.id !== id) fail(403, 'pc_only')
    await phones.remove(id)
    if (viaPhone(req.raw)) reply.header('Set-Cookie', cookie(''))
    return { ok: true }
  })

  // In front of the door: a phone that has nothing yet. Guessing is slow and soon over.
  let tries = 0
  const calm = setInterval(() => (tries = 0), 60000)
  calm.unref()
  app.addHook('onClose', async () => clearInterval(calm))
  const stranger = (req: FastifyRequest) => {
    if (!viaPhone(req.raw)) fail(403, 'phone_only')
    if (++tries > 40) fail(429, 'try_later')
  }
  const welcome = (reply: FastifyReply, token: string) => {
    reply.header('Set-Cookie', cookie(token))
    return { state: 'ready' as const }
  }
  app.post(root + '/pair', { bodyLimit: 2048 }, async (req, reply) => {
    stranger(req)
    const { key } = z.strictObject({ key: z.string().min(10).max(64) }).parse(req.body)
    const hash = digest(key)
    const found = phones.keys.get(hash)
    if (!found || found.until <= Date.now()) {
      // What was too late once stays so, whatever the clock says later.
      phones.keys.delete(hash)
      fail(410, 'key_used')
    }
    if (!--found.uses) phones.keys.delete(hash)
    return welcome(reply, await phones.admit(model(req.headers['user-agent']), found.phone))
  })
  // Without a key the phone shows a number, and the PC asks whether it is yours.
  app.post(root + '/knock', { bodyLimit: 2048 }, async (req) => {
    stranger(req)
    while (phones.knocks.size >= 4) phones.knocks.delete(phones.knocks.keys().next().value!)
    const id = randomBytes(24).toString('base64url')
    const number = String(randomInt(1000, 10000))
    phones.knocks.set(id, {
      name: model(req.headers['user-agent']),
      number,
      until: Date.now() + 10 * 60000
    })
    return { id, number }
  })
  app.post(root + '/knock/again', { bodyLimit: 2048 }, async (req, reply) => {
    if (!viaPhone(req.raw)) fail(403, 'phone_only')
    const { id } = Knock.parse(req.body)
    const knock = phones.knocks.get(id)
    if (!knock || knock.until <= Date.now()) {
      phones.knocks.delete(id)
      fail(410, 'key_used')
    }
    if (!knock.token) return { state: 'waiting' }
    phones.knocks.delete(id)
    return welcome(reply, knock.token)
  })
  app.post(root + '/knock/answer', async (req) => {
    await atPc(req)
    const { id, allow } = Knock.extend({ allow: z.boolean() }).parse(req.body)
    const knock = phones.knocks.get(id)
    if (!knock || knock.until <= Date.now()) {
      phones.knocks.delete(id)
      fail(410, 'key_used')
    }
    if (!allow) phones.knocks.delete(id)
    else if (!knock.let) {
      // One yes is one phone, also when it is said in two windows.
      knock.let = true
      knock.token = await phones.admit(knock.name).catch((error) => {
        knock.let = false
        throw error
      })
    }
    return phones.status()
  })

  app.post(root + '/here', { bodyLimit: 1024 }, async (req, reply) => {
    const { deviceId, phone } = await onPhone(req)
    const { visible } = z.strictObject({ visible: z.boolean() }).parse(req.body)
    if (visible) phones.looking.set(deviceId, Date.now())
    else phones.looking.delete(deviceId)
    const now = new Date()
    if (now.getTime() - Date.parse(phone.seenAt) > 60000) {
      phone.seenAt = now.toISOString()
      void phones.save()
    }
    // A phone in use stays signed in.
    const until = new Date(now.getTime() + year * 1000).toISOString()
    const edge = new Date(now.getTime() + (year - 7 * 86400) * 1000).toISOString()
    const late = await db.one(
      sql`UPDATE auth_sessions SET expires_at=${until} WHERE device_id=${deviceId} AND expires_at<${edge} RETURNING device_id`
    )
    const token = req.headers.cookie?.match(/(?:^|;\s*)aibo_session=([\w-]{43})(?:;|$)/)?.[1]
    if (late && token) reply.header('Set-Cookie', cookie(token))
    return { ok: true }
  })
  app.put(root + '/push', { bodyLimit: 4096 }, async (req) => {
    const { deviceId, phone } = await onPhone(req)
    const { endpoint, keys } = Subscription.parse(req.body)
    // The app on the home screen is where a notification opens, so its address counts.
    phone.push = [
      ...phone.push.filter((p) => p.session !== deviceId && p.endpoint !== endpoint),
      { endpoint, keys, session: deviceId }
    ].slice(-3)
    await phones.save()
    return { ok: true }
  })
  app.delete(root + '/push', async (req) => {
    const { deviceId, phone } = await onPhone(req)
    phone.push = phone.push.filter((p) => p.session !== deviceId)
    await phones.save()
    return { ok: true }
  })
}
