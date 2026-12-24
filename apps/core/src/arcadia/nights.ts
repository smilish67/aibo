import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { askAibo } from '../agents/aibo.ts'
import { UsageLimit } from '../agents/way.ts'
import { localDay, localTime } from '../apps/clock.ts'
import { embedded, operator } from '../desktop/host.ts'
import { workSessions } from '../desktop/work-sessions.ts'
import { loadSkills } from '../assistant/skills.ts'
import { tellMemory, wentAlong } from './along.ts'
import { deeds } from './deeds.ts'
import { dream } from './dream.ts'
import { strength } from './journal.ts'
import { enough, leadsTo, pageOf, PageTitle, type Memory } from './note.ts'
import { moveIn } from './older.ts'
import type { Dream } from './report.ts'
import { memoryOf } from './vault.ts'

const base = '/api/workspaces/:workspaceId/arcadia/vault'
/** A memory as the screens list it. In how many different things it showed: a guess counts from
 * `enough` on. */
const listed = ({ file: _, ...m }: Memory) => ({
  ...m,
  times: strength(m.seen),
  ...(m.guess ? { enough } : {})
})
const title = PageTitle
const minute = 60_000
/** Reading some days takes a model minutes, and nobody is waiting for it. */
const patience = 10 * minute
/** Longer than any night takes. After that somebody else may do it. */
const longest = 90 * minute

// The memory of everybody who works with Aibo. It is a folder of Markdown files, so on a PC everything
// here can also be read and changed with any other editor.
export function installNights(ctx: Context) {
  const { app, db } = ctx
  const running = new Map<string, Promise<Dream | undefined>>()
  const tried = new Map<string, number>()
  /** Until when a model has nothing left to give. */
  let resting = 0
  // Where several Cores share one database, each night is done by one of them. On a PC there is only
  // one, which goes on by itself after it was closed in the middle.
  const me = embedded() ? 'pc' : randomUUID()
  const memory = (a: Actor) => memoryOf(ctx, a)
  const nameOf = (a: Actor) => ['arcadia', a.workspaceId, a.user.id].join('/')

  /** On a PC there is one memory, that of its owner. */
  async function auth(req: Parameters<Context['security']['actor']>[0]) {
    const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
    const a = await ctx.security.actor(req, workspaceId, true)
    if (embedded() && !(await operator(db, a))) fail(404, 'not_found')
    return a
  }
  async function claim(a: Actor) {
    const now = Date.now()
    return db.one(sql`INSERT INTO worker_leases(name,holder,expires_at)
      VALUES(${nameOf(a)},${me},${new Date(now + longest).toISOString()})
      ON CONFLICT(name) DO UPDATE SET holder=excluded.holder,expires_at=excluded.expires_at
      WHERE worker_leases.expires_at<=${new Date(now).toISOString()} OR worker_leases.holder=${me}
      RETURNING name`)
  }
  const giveBack = (a: Actor) =>
    db.rows(sql`DELETE FROM worker_leases WHERE name=${nameOf(a)} AND holder=${me}`)
  const busy = async (a: Actor) =>
    !!(await db.one(sql`SELECT 1 AS yes FROM worker_leases WHERE name=${nameOf(a)}
      AND expires_at>${new Date().toISOString()}`))

  async function tidyUp(a: Actor, includeToday: boolean) {
    const projects = await db.rows<{ id: string; name: string }>(
      sql`SELECT id,name FROM projects WHERE workspace_id=${a.workspaceId} AND archived_at IS NULL`
    )
    await deeds(ctx, a).collect()
    await workSessions(ctx)?.learn(a)
    const skills = [...(await loadSkills()).values()].map(
      ({ name, description }) => [name, description.split('. ')[0]] as const
    )
    return dream(memory(a), {
      today: localDay(new Date()),
      projects,
      skills: new Map(skills),
      think: (prompt) => askAibo(ctx, a, prompt, { most: patience }),
      includeToday
    })
  }
  const tell = (a: Actor, date?: string) => tellMemory(ctx, a, date)
  function sleep(a: Actor, includeToday: boolean) {
    const key = nameOf(a)
    const now = running.get(key)
    if (now) return now
    const job = (async () => {
      if (!(await claim(a))) return
      try {
        await wentAlong(ctx, a).sweep()
        return await tidyUp(a, includeToday)
      } finally {
        await giveBack(a)
      }
    })().finally(() => {
      running.delete(key)
      tell(a)
    })
    running.set(key, job)
    return job
  }

  /** A used-up allowance is no failed night. It goes on when there is some again. */
  function failed(error: unknown) {
    if (!(error instanceof UsageLimit)) {
      app.log.warn({ worker: 'arcadia' }, 'Dreaming did not finish')
      return false
    }
    resting = +(error.until ?? Date.now() + 60 * minute)
    return true
  }

  // At three in the morning, or as soon as the PC is on after that.
  async function night() {
    const now = new Date()
    if (localTime(now) < '03:00' || +now < resting) return
    const today = localDay(now)
    const people = await db.rows<{ workspaceId: string; role: Actor['role'] } & Actor['user']>(
      sql`SELECT m.workspace_id AS "workspaceId",m.role,u.id,u.email,u.name FROM workspace_members m
        JOIN users u ON u.id=m.user_id WHERE m.role<>'guest' ORDER BY u.created_at,u.id,m.workspace_id`
    )
    for (const { workspaceId, role, ...user } of people) {
      const a = { user, workspaceId, role } as Actor
      const key = nameOf(a) + '/' + today
      const notes = memory(a)
      if (!notes.begun() || (tried.get(key) ?? 0) >= 3) continue
      if (embedded() && !(await operator(db, a))) continue
      if ((await notes.dreams()).at(-1)?.date === today) continue
      if (!(await notes.pages('', today)).unread.length) continue
      const limited = await sleep(a, false).then(() => false, failed)
      // One allowance is for everybody.
      if (limited) return
      tried.set(key, (tried.get(key) ?? 0) + 1)
    }
  }
  let timer: NodeJS.Timeout | undefined
  let turn: Promise<void> | undefined
  const look = () => {
    turn ??= night()
      .catch(() => {})
      .finally(() => (turn = undefined))
  }
  app.addHook('onReady', async () => {
    localDay(new Date()) // A time zone that does not exist is noticed at the start.
    timer = setInterval(look, 10 * minute).unref()
    // Leave the first minutes to the person who has just opened the app.
    setTimeout(look, 3 * minute).unref()
  })
  app.addHook('preClose', async () => clearInterval(timer))

  app.get(base, async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const a = await auth(req)
    await moveIn(ctx, a)
    const notes = memory(a)
    const [memories, dreams, days, dreaming] = await Promise.all([
      notes.list(),
      notes.dreams(),
      notes.days(),
      busy(a)
    ])
    const target = leadsTo(memories)
    return {
      memories: memories.map((m) => ({ ...listed(m), links: m.links.map(target) })),
      // The whole page of before is only there to be put back.
      dreams: dreams
        .reverse()
        .slice(0, 14)
        .map((d) => ({ ...d, changes: d.changes.map(({ was: _, file: __, ...change }) => change) })),
      days: days.reverse().slice(0, 60),
      dreaming,
      ...(resting > Date.now() ? { resting: new Date(resting).toISOString() } : {})
    }
  })
  app.get(base + '/along', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const a = await auth(req)
    const { project } = z.object({ project: Id.optional() }).parse(req.query)
    return wentAlong(ctx, a).counts(project)
  })
  app.get(base + '/along/:id', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const a = await auth(req)
    const { id } = z.object({ workspaceId: Id, id: Id }).parse(req.params)
    const found = (await wentAlong(ctx, a).of(id)) ?? fail(404, 'not_found')
    return { ...found, memories: found.memories.map(listed) }
  })
  app.post(base + '/along/corrected', async (req) => {
    const a = await auth(req)
    const { id } = z.strictObject({ id: Id, right: z.literal(false) }).parse(req.body)
    if (!(await deeds(ctx, a).disown(id))) fail(404, 'not_found')
    tell(a)
    return {}
  })
  app.get(base + '/where', async (req) => {
    const notes = memory(await auth(req))
    if (!embedded()) fail(404, 'not_found')
    await notes.list()
    return { path: notes.root }
  })
  app.get(base + '/day/:date', async (req) => {
    const a = await auth(req)
    const { date } = z.object({ workspaceId: Id, date: z.iso.date() }).parse(req.params)
    return { text: await memory(a).day(date) }
  })
  app.get(base + '/question', async (req) => {
    const last = (await memory(await auth(req)).dreams()).at(-1)
    if (last?.question?.status !== 'pending') return {}
    const { text, note, was, seen = [] } = last.question
    return { date: last.date, digest: last.digest, text, body: note.body, was, seen }
  })
  app.post(base + '/question', async (req) => {
    const a = await auth(req)
    const { date, decision } = z
      .strictObject({ date: z.iso.date(), decision: z.enum(['accept', 'dismiss']) })
      .parse(req.body)
    const yes = decision === 'accept'
    if (!(await memory(a).answer(date, yes))) fail(409, 'question_resolved')
    tell(a, date)
    return { status: yes ? 'accepted' : 'dismissed' }
  })
  app.put(base + '/note', async (req) => {
    const a = await auth(req)
    const input = z.strictObject({ title, body: z.string().trim().min(1).max(6000) }).parse(req.body)
    const notes = memory(a)
    const before = pageOf(await notes.list(), input.title)
    if (!before) fail(404, 'not_found')
    // Something its owner wrote themselves is confirmed by definition.
    const saved = await notes.save(
      {
        title: before.title,
        kind: before.kind,
        body: input.body,
        when: before.when,
        everywhere: !before.projectId
      },
      before.projectId ? { id: before.projectId, name: before.project ?? '' } : undefined,
      { confirmed: true }
    )
    if (!saved) fail(422, 'secret')
    tell(a)
    return saved.memory
  })
  app.post(base + '/archive', async (req) => {
    const a = await auth(req)
    const gone = await memory(a).forget(z.strictObject({ title }).parse(req.body).title)
    if (!gone) fail(404, 'not_found')
    tell(a)
    return { name: gone.name }
  })
  /** A guess is right or it is not. Then it is a memory like any other, or is not made again. */
  app.post(base + '/guess', async (req) => {
    const a = await auth(req)
    const { title: name, right } = z.strictObject({ title, right: z.boolean() }).parse(req.body)
    const done = (await memory(a).settle(name, right)) ?? fail(404, 'not_found')
    tell(a)
    return done
  })
  app.post(base + '/restore', async (req) => {
    const a = await auth(req)
    const { name } = z.strictObject({ name: z.string().min(1).max(255) }).parse(req.body)
    const done = await memory(a).restore(name)
    if (!done) fail(404, 'not_found')
    if (done === 'taken') fail(409, 'memory_exists')
    tell(a)
    return {}
  })
  // This takes about a minute, so nobody waits for it. The event says it is done.
  app.post(base + '/dream', async (req) => {
    const a = await auth(req)
    void sleep(a, true).catch(failed)
    return { dreaming: true }
  })
  // Take back one night. Notes changed again since then are left as they are.
  app.post(base + '/undo', async (req) => {
    const a = await auth(req)
    const { date } = z.strictObject({ date: z.iso.date() }).parse(req.body)
    const notes = memory(a)
    const night = (await notes.dreams()).find((d) => d.date === date)
    if (!night) fail(404, 'not_found')
    const left = new Set<string>()
    for (const change of night.changes.toReversed())
      if (!(await notes.revert(change))) left.add(change.title)
    const digest = [
      tr('Undone.'),
      ...(left.size ? [tr('Later changes were left as they are.'), [...left].join(' · ')] : [])
    ].join(' ')
    // Reverting may have withdrawn the question of this night.
    const now = (await notes.dreams()).find((d) => d.date === date) ?? night
    await notes.saveDream({ ...now, changes: [], digest })
    tell(a)
    return {}
  })
}
