import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { localDay, timeZone } from '../apps/clock.ts'
import { embedded, operator } from '../desktop/host.ts'
import { localAnswer } from '../desktop/index.ts'
import { deeds } from './deeds.ts'
import { dream } from './dream.ts'
import { questions, scopeOf } from './memory.ts'
import { enough, filename, strength, vault, type Dream } from './vault.ts'

const base = '/api/workspaces/:workspaceId/arcadia/vault'
const title = z.string().trim().min(1).max(80)
const hour = (now: Date) =>
  Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: timeZone(), hour: '2-digit', hourCycle: 'h23' }).format(
      now
    )
  )

// The memory of the person at this PC. It is a folder of Markdown files, so
// everything here can also be read and changed with any other editor.
export function installNights(ctx: Context) {
  if (!embedded()) return
  const { app, db } = ctx
  const running = new Map<string, Promise<Dream | undefined>>()
  const tried = new Map<string, number>()
  const memory = (a: Actor) => vault(ctx.dataRoot, scopeOf(a))

  async function auth(req: Parameters<Context['security']['actor']>[0]) {
    const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
    const a = await ctx.security.actor(req, workspaceId, true)
    if (!(await operator(db, a))) fail(404, 'not_found')
    return a
  }
  function sleep(a: Actor, includeToday: boolean) {
    const key = a.workspaceId + '/' + a.user.id
    const now = running.get(key)
    if (now) return now
    const job = (async () => {
      const projects = await db.rows<{ id: string; name: string }>(
        sql`SELECT id,name FROM projects WHERE workspace_id=${a.workspaceId} AND archived_at IS NULL`
      )
      await deeds(ctx, a).collect()
      const result = await dream(
        memory(a),
        localDay(new Date()),
        projects,
        (prompt) => localAnswer(ctx, a, prompt),
        includeToday
      )
      return result
    })().finally(() => {
      running.delete(key)
      void ctx.security
        .publish(scopeOf(a), { type: 'arcadia:question', questionId: 'dream-' + localDay(new Date()) })
        .catch(() => {})
    })
    running.set(key, job)
    return job
  }

  // At three in the morning, or as soon as the PC is on after that.
  async function night() {
    const now = new Date()
    if (hour(now) < 3) return
    const today = localDay(now)
    const user = await db.one<{ id: string; email: string; name: string }>(
      sql`SELECT id,email,name FROM users ORDER BY created_at,id LIMIT 1`
    )
    if (!user) return
    const rooms = await db.rows<{ workspace_id: string }>(
      sql`SELECT workspace_id FROM workspace_members WHERE user_id=${user.id} AND role='owner'`
    )
    for (const { workspace_id } of rooms) {
      const a = { user, workspaceId: workspace_id, role: 'owner' } as unknown as Actor
      const key = workspace_id + '/' + today
      if ((tried.get(key) ?? 0) >= 3) continue
      const notes = memory(a)
      const last = (await notes.dreams()).at(-1)?.date ?? ''
      if (last >= today || !(await notes.days()).some((d) => d >= last && d < today)) continue
      tried.set(key, (tried.get(key) ?? 0) + 1)
      await sleep(a, false).catch(() => app.log.warn({ worker: 'arcadia' }, 'Dreaming did not finish'))
    }
  }
  let timer: NodeJS.Timeout | undefined
  app.addHook('onReady', async () => {
    // Leave the first minutes to the person who has just opened the app.
    timer = setInterval(() => void night().catch(() => {}), 10 * 60_000).unref()
    setTimeout(() => void night().catch(() => {}), 3 * 60_000).unref()
  })
  app.addHook('preClose', async () => clearInterval(timer))

  /** Rules accepted in the previous version belong to the same memory. */
  async function adopt(a: Actor) {
    const notes = memory(a)
    if (await notes.used()) return
    const kept = (await questions(db, scopeOf(a))).filter((q) => q.status === 'accepted')
    for (const q of kept)
      await notes.save(
        {
          title: q.proposedRuleMd.slice(0, 60),
          kind: 'preference',
          body: q.proposedRuleMd,
          everywhere: true
        },
        undefined,
        true
      )
  }

  app.get(base, async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const a = await auth(req)
    await adopt(a)
    const notes = memory(a)
    const [memories, dreams, days] = await Promise.all([notes.list(), notes.dreams(), notes.days()])
    return {
      // How often a guess was seen, and how often it takes until Aibo goes by it.
      memories: memories.map((m) => (m.guess ? { ...m, times: strength(m.seen), enough } : m)),
      dreams: dreams.reverse().slice(0, 14),
      days: days.reverse().slice(0, 60),
      dreaming: running.has(a.workspaceId + '/' + a.user.id)
    }
  })
  app.get(base + '/where', async (req) => {
    const notes = memory(await auth(req))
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
    return last?.question?.status === 'pending'
      ? { date: last.date, digest: last.digest, text: last.question.text, body: last.question.note.body }
      : {}
  })
  app.post(base + '/question', async (req) => {
    const a = await auth(req)
    const { date, decision } = z
      .strictObject({ date: z.iso.date(), decision: z.enum(['accept', 'dismiss']) })
      .parse(req.body)
    const notes = memory(a)
    const found = (await notes.dreams()).find((d) => d.date === date)
    if (found?.question?.status !== 'pending') fail(409, 'question_resolved')
    const { note, project, projectId } = found.question
    // The answer is about the words that were shown, whatever stands under this title by now.
    if (decision === 'dismiss') await notes.settle(note.title, false, note.body)
    else {
      const now = (await notes.list()).find((m) => m.title === filename(note.title))
      if (now && !now.guess && now.confirmed && now.body !== note.body) fail(409, 'question_resolved')
      await notes.save(note, project && projectId ? { id: projectId, name: project } : undefined, true)
    }
    found.question.status = decision === 'accept' ? 'accepted' : 'dismissed'
    await notes.saveDream(found)
    return { status: found.question.status }
  })
  app.put(base + '/note', async (req) => {
    const a = await auth(req)
    const input = z.strictObject({ title, body: z.string().trim().min(1).max(6000) }).parse(req.body)
    const notes = memory(a)
    const before = (await notes.list()).find((m) => m.title === input.title)
    if (!before) fail(404, 'not_found')
    // Something its owner wrote themselves is confirmed by definition.
    const saved = await notes.save(
      { title: before.title, kind: before.kind, body: input.body, everywhere: !before.projectId },
      before.projectId ? { id: before.projectId, name: before.project ?? '' } : undefined,
      true
    )
    if (!saved) fail(422, 'secret')
    return saved.memory
  })
  app.post(base + '/archive', async (req) => {
    const a = await auth(req)
    const gone = await memory(a).forget(z.strictObject({ title }).parse(req.body).title)
    if (!gone) fail(404, 'not_found')
    return { name: gone.name }
  })
  /** A guess is right or it is not. Then it is a memory like any other, or is not made again. */
  app.post(base + '/guess', async (req) => {
    const a = await auth(req)
    const { title: name, right } = z.strictObject({ title, right: z.boolean() }).parse(req.body)
    return (await memory(a).settle(name, right)) ?? fail(404, 'not_found')
  })
  app.post(base + '/restore', async (req) => {
    const a = await auth(req)
    const { name } = z.strictObject({ name: z.string().min(1).max(200) }).parse(req.body)
    const done = await memory(a).restore(name)
    if (!done) fail(404, 'not_found')
    if (done === 'taken') fail(409, 'memory_exists')
    return {}
  })
  // This takes about a minute, so nobody waits for it. The event says it is done.
  app.post(base + '/dream', async (req) => {
    const a = await auth(req)
    void sleep(a, true).catch(() => app.log.warn({ worker: 'arcadia' }, 'Dreaming did not finish'))
    return { dreaming: true }
  })
  // Take back one night. Notes changed again since then are left as they are.
  app.post(base + '/undo', async (req) => {
    const a = await auth(req)
    const { date } = z.strictObject({ date: z.iso.date() }).parse(req.body)
    const notes = memory(a)
    const night = (await notes.dreams()).find((d) => d.date === date)
    if (!night) fail(404, 'not_found')
    for (const change of night.changes.toReversed()) {
      const current = (await notes.list()).find((m) => m.title === change.title)
      const id = current?.projectId ?? change.projectId
      const home = change.was
        ? (change.was.home ?? undefined)
        : id
          ? { id, name: current?.project ?? change.project ?? '' }
          : undefined
      if (change.seen) {
        if (!current?.guess || current.body !== change.after) continue
        const { title } = current
        if (change.before === undefined) await notes.archive(title)
        else
          await notes.guess(
            { title, kind: 'preference', body: change.before, everywhere: !home },
            home,
            change.seen,
            true
          )
        continue
      }
      if (change.op === 'save' && current?.body !== change.after?.trim()) continue
      if (change.op === 'archive' && current) continue
      if (change.op === 'save' && change.before === undefined) await notes.archive(change.title)
      else if (change.before !== undefined)
        await notes.save(
          {
            title: change.title,
            kind: change.was?.kind ?? current?.kind ?? change.kind ?? 'fact',
            body: change.before,
            everywhere: !home
          },
          home
        )
    }
    await notes.saveDream({ ...night, changes: [], digest: tr('Undone.') })
    return {}
  })
}
