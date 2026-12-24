import { randomBytes } from 'node:crypto'
import { AssistantLink, Id, type AppManifest } from '@aibo/protocol'
import { isLanguage, language, tr, type Language } from '@aibo/words'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { audience } from '../desk/access.ts'
import { embedded } from '../desktop/host.ts'
import { cron } from './clock.ts'
import { put } from './runtime.ts'

// What Aibo does by itself at set times, because somebody asked for it: a reminder, a summary every
// morning, an eye on something. Each is a row among the apps. Its name, its time and its switch stand
// there, and the rest in the values beside it.

const day = 864e5
/** So many at a time. Each costs an answer of the model whenever its turn comes. */
export const most = 10

const Kept = z.object({
  /** What is to be done, as Aibo noted it down for itself. Of a reminder, the words to say. */
  task: z.string(),
  once: z.boolean(),
  remind: z.boolean(),
  /** Empty while no project was open. */
  projectId: z.string(),
  areaId: Id.optional(),
  /** Where it was asked for, and the language there. On a PC there is only one. */
  deviceId: z.string(),
  language: z.string().optional(),
  /** It was set or changed. A time before that is no turn of it. */
  since: z.iso.datetime(),
  /** The documents and views it keeps up to date, latest first. */
  made: z.array(AssistantLink).max(3)
})
const Last = z.object({
  at: z.iso.datetime(),
  text: z.string(),
  links: z.array(AssistantLink).max(16).optional(),
  /** There was nothing to tell. */
  quiet: z.literal(true).optional(),
  failed: z.literal(true).optional(),
  /** The person has heard of it, or need not. */
  told: z.literal(true).optional()
})
/** How it went the last time. */
export type Last = z.output<typeof Last>
export type Scheduled = z.output<typeof Kept> & {
  id: string
  workspaceId: string
  ownerId: string
  name: string
  cron: string
  on: boolean
  /** The latest turn that was taken. */
  ranAt: string | null
  /** Somebody is at it, or was when the app was closed. */
  begun: boolean
  last?: Last
}
/** What somebody can set. */
export type Wish = Pick<Scheduled, 'name' | 'task' | 'cron' | 'once' | 'remind'>

type Row = Pick<Scheduled, 'id' | 'workspaceId' | 'ownerId' | 'name' | 'cron' | 'ranAt'> & {
  enabled: number
  status: string | null
  kept: string
  last: string | null
}
async function rows(tx: Query, where: ReturnType<typeof sql>): Promise<Scheduled[]> {
  const found = await tx.rows<Row>(sql`SELECT a.id,a.workspace_id AS "workspaceId",
    a.owner_id AS "ownerId",a.name,a.cron_expr AS cron,a.last_run_at AS "ranAt",a.enabled,
    a.last_status AS status,
    k.value_json AS kept,l.value_json AS last
    FROM global_apps a JOIN global_app_kv k ON k.app_id=a.id AND k.key='scheduled'
    LEFT JOIN global_app_kv l ON l.app_id=a.id AND l.key='last'
    WHERE a.source_artifact_id IS NULL AND ${where} ORDER BY a.name,a.id`)
  return found.flatMap(({ kept, last, enabled, status, ...row }) => {
    const own = Kept.safeParse(JSON.parse(kept))
    if (!own.success) return []
    const went = Last.safeParse(last && JSON.parse(last))
    return [
      {
        ...row,
        ...own.data,
        on: !!enabled,
        begun: status === 'begun',
        last: went.success ? went.data : undefined
      }
    ]
  })
}
/** All that are switched on, whoever they belong to. */
export const switchedOn = (tx: Query) => rows(tx, sql`a.enabled=1`)
/** Those of one person. What belongs to a project that was put away rests with it. */
export async function scheduledBy({ db }: Pick<Context, 'db'>, a: Actor) {
  const own = await rows(db, sql`a.workspace_id=${a.workspaceId} AND a.owner_id=${a.user.id}`)
  if (!own.length) return own
  const open = await db.rows<{ id: string }>(
    sql`SELECT id FROM projects WHERE workspace_id=${a.workspaceId} AND archived_at IS NULL`
  )
  const there = new Set(['', ...open.map(({ id }) => id)])
  return own.filter(({ projectId }) => there.has(projectId))
}
export const scheduledById = async (ctx: Pick<Context, 'db'>, a: Actor, id: string) =>
  (await scheduledBy(ctx, a)).find((one) => one.id === id)

/** The five fields, or nothing where they make no sense or come round more than once an hour. */
export function timesOf(text: string) {
  const fields = text.trim().replace(/\s+/g, ' ')
  if (!/^\d{1,2}(?: [\d*,/#L-]+){4}$/.test(fields)) return
  try {
    after(fields, new Date())
    return fields
  } catch {
    // Such a day never comes.
  }
}
/** How often it comes round on a day that is meant. */
export const timesADay = (one: Pick<Wish, 'cron' | 'once'>) =>
  one.once ? 1 : cron(one.cron, new Date()).fields.hour.values.length
const after = (times: string, at: Date) => cron(times, at).next().toDate()
/** The latest one up to this moment. The calendar only knows what lies strictly before. */
const upTo = (times: string, at: Date) =>
  cron(times, new Date(+at + 1))
    .prev()
    .toDate()

/** Since when it has not had a turn. */
const waitsSince = ({ since, ranAt }: Scheduled) => new Date(ranAt && ranAt > since ? ranAt : since)
/** It was meant for one time, and that has been. */
export const isOver = ({ once, since, ranAt }: Scheduled) => once && !!ranAt && ranAt > since

/** When it is its turn the next time. */
export function nextTurn(one: Scheduled, now = new Date()) {
  if (!one.on || isOver(one)) return
  return after(one.cron, one.once ? new Date(one.since) : now)
}
/** The turn that has come and nobody took: just now, or while the app was closed. What comes round
 * again anyway is not made up for after more than a day. */
export function turnNow(one: Scheduled, now: Date) {
  if (!one.on || isOver(one)) return
  const first = after(one.cron, waitsSince(one))
  if (first > now) return
  const turn = one.once ? first : upTo(one.cron, now)
  return one.once || +now - +turn <= day ? turn : undefined
}

export const changed = (ctx: Context, a: Actor, id: string) =>
  void ctx.security.publish(audience(a), { type: 'app:changed', appId: id }).catch(() => {})

/** The form every app has, for whoever looks at the table from outside. */
const manifest = (id: string, { name, cron }: Wish): AppManifest => ({
  id,
  name,
  version: '1.0.0',
  schedule: cron,
  entrypoint: './scheduled.ts',
  mcpTools: [{ name: 'do_now', description: 'Do it now' }],
  mobileSheet: { widgets: [{ type: 'action', tool: 'do_now', label: 'Do it now' }] }
})
async function insert(tx: Query, one: Scheduled) {
  const { id, workspaceId, ownerId, name, cron, on, ranAt, last } = one
  await tx.rows(sql`INSERT INTO global_apps(id,workspace_id,owner_id,slug,name,manifest_json,cron_expr,
    enabled,last_run_at) VALUES(${id},${workspaceId},${ownerId},${id},${name},
    ${JSON.stringify(manifest(id, one))},${cron},${Number(on)},${ranAt})`)
  await put(tx, id, { scheduled: Kept.parse(one), ...(last ? { last } : {}) }, new Date())
}
async function room(tx: Query, a: Actor) {
  if (tx.dialect === 'pg')
    await tx.one(sql`SELECT 1 FROM workspace_members WHERE workspace_id=${a.workspaceId}
      AND user_id=${a.user.id} FOR UPDATE`)
  const own = await rows(
    tx,
    sql`a.enabled=1 AND a.workspace_id=${a.workspaceId}
    AND a.owner_id=${a.user.id}`
  )
  if (own.length >= most) fail(409, 'too_many')
}

const allowed = (ctx: Context, a: Actor, p: string) =>
  ctx.security.guard(a, {
    tier: 1,
    action: 'app.schedule',
    label: tr('Set a time'),
    projectId: p || undefined
  })
export async function schedule(ctx: Context, a: Actor, p: string, wish: Wish): Promise<Scheduled> {
  await allowed(ctx, a, p)
  const one: Scheduled = {
    ...wish,
    id: 'task-' + randomBytes(5).toString('hex'),
    workspaceId: a.workspaceId,
    ownerId: a.user.id,
    on: true,
    ranAt: null,
    begun: false,
    projectId: p,
    areaId: a.areaId,
    deviceId: a.deviceId,
    ...(embedded() ? {} : { language: language() }),
    since: new Date().toISOString(),
    made: []
  }
  await ctx.db.transaction(async (tx) => {
    await room(tx, a)
    await insert(tx, one)
  })
  changed(ctx, a, one.id)
  return one
}
/** Puts something in its place, or takes it away. */
async function write(tx: Query, id: string, next: Scheduled | undefined) {
  await tx.rows(sql`DELETE FROM global_apps WHERE id=${id}`)
  if (next) await insert(tx, next)
}
const mine = (a: Actor, id: string) =>
  sql`a.id=${id} AND a.workspace_id=${a.workspaceId} AND a.owner_id=${a.user.id}`
async function own(ctx: Context, a: Actor, id: string) {
  const [one] = await rows(ctx.db, mine(a, id))
  if (!one) fail(404, 'not_found')
  await allowed(ctx, a, one.projectId)
  return one
}
export async function reschedule(
  ctx: Context,
  a: Actor,
  id: string,
  wish: Partial<Wish & Pick<Scheduled, 'on'>>
) {
  await own(ctx, a, id)
  const both = await ctx.db.transaction(async (tx) => {
    const [before] = await rows(tx, mine(a, id))
    if (!before) fail(404, 'not_found')
    const after = { ...before, ...wish, since: new Date().toISOString() }
    if (after.on && !before.on) await room(tx, a)
    await write(tx, id, after)
    return { before, after }
  })
  changed(ctx, a, id)
  return both
}
export async function unschedule(ctx: Context, a: Actor, id: string) {
  const before = await own(ctx, a, id)
  await write(ctx.db, id, undefined)
  changed(ctx, a, id)
  return before
}
const gist = (one?: Scheduled) =>
  one && JSON.stringify([one.name, one.task, one.cron, one.once, one.remind, one.on])
/** Takes a change back, unless somebody has changed it again since. */
export async function putBack(
  ctx: Context,
  a: Actor,
  { before, after }: { before?: Scheduled; after?: Scheduled }
) {
  const { id } = (before ?? after)!
  await ctx.db.transaction(async (tx) => {
    const [now] = await rows(tx, mine(a, id))
    if (gist(now) !== gist(after)) fail(409, 'edit_conflict')
    await write(tx, id, before && { ...before, since: new Date().toISOString() })
  })
  changed(ctx, a, id)
}

/** That it does not work is told once, and again only after it has worked. */
export const knownToFail = ({ last }: Scheduled) => !!last?.failed && !!last.told
/** Takes the turn, so that nobody else does it as well. Until it is over it counts as cut off.
 * What the person starts by hand is no turn. */
export const begin = ({ db }: Context, one: Scheduled, now: Date, cutOff: string, turn: boolean) =>
  db.transaction(async (tx) => {
    const { id, ranAt } = one
    const at = now.toISOString()
    const free = turn
      ? sql`AND ${ranAt ? sql`last_run_at=${ranAt}` : sql`last_run_at IS NULL`}`
      : sql.empty()
    const taken = await tx.one(sql`UPDATE global_apps SET last_status='begun',
      last_run_at=${turn ? at : ranAt} WHERE id=${id} ${free} RETURNING id`)
    const last: Last = {
      at,
      text: cutOff,
      failed: true,
      ...(knownToFail(one) ? { told: true as const } : {})
    }
    if (taken) await put(tx, id, { last }, now)
    return !!taken
  })
/** Gives the turn back, for it to be taken later. */
export const giveBack = ({ db }: Context, { id, ranAt }: Scheduled, last: Last) =>
  db.transaction(async (tx) => {
    await tx.rows(sql`UPDATE global_apps SET last_run_at=${ranAt},last_status='failed' WHERE id=${id}`)
    await put(tx, id, { last }, new Date())
  })
export const settle = ({ db }: Context, { id }: Scheduled, last: Last, made: AssistantLink[] = []) =>
  db.transaction(async (tx) => {
    // It may have been changed or removed while it was at work.
    const [now] = await rows(tx, sql`a.id=${id}`)
    if (!now) return
    const status = last.failed ? 'failed' : last.quiet ? 'quiet' : 'ok'
    await tx.rows(sql`UPDATE global_apps SET last_status=${status},enabled=${Number(now.on && !isOver(now))}
      WHERE id=${id}`)
    const key = (link: AssistantLink) => link.kind + ('id' in link ? link.id : '')
    const all = [...made, ...now.made]
    const latest = all.filter((x, i) => all.findIndex((y) => key(y) === key(x)) === i).slice(0, 3)
    await put(tx, id, { last, scheduled: Kept.parse({ ...now, made: latest }) }, new Date())
  })
/** The person has heard what came of it. It may have been at work again since. */
export const heard = ({ db }: Context, one: Scheduled) =>
  db.transaction(async (tx) => {
    const [now] = await rows(tx, sql`a.id=${one.id}`)
    if (now?.last && now.last.at === one.last?.at)
      await put(tx, one.id, { last: { ...now.last, told: true } }, new Date())
  })
/** What was meant for one time and is over goes a day after the person heard of it. */
export async function sweep({ db }: Context, now: Date) {
  const past = new Date(+now - day).toISOString()
  for (const one of await rows(db, sql`a.enabled=0 AND a.last_run_at<${past}`))
    if (isOver(one) && one.last?.told) await db.rows(sql`DELETE FROM global_apps WHERE id=${one.id}`)
}
/** The language it was asked for in, where every browser has its own. */
export const languageOf = ({ language }: Scheduled): Language | undefined =>
  isLanguage(language) ? language : undefined
