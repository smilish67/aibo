import { z } from 'zod'
import { AgentChoice, Id, Label, type BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { embedded } from '../desktop/host.ts'
import { workSessions, type WorkSession } from '../desktop/work-sessions.ts'
import { access, audience, lockProject, projectKeys, projectRoot } from './access.ts'
import { announceCard, insertCard, visibleCard } from './board.ts'
import { getTabs } from './tabs.ts'

// A window on the board shows a part of the app as it is right now: a session, a web page or a
// file of the work folder. The card only says which one. It belongs to whoever put it there, and
// taking it away ends nothing.
const place = {
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  width: z.number().min(320).max(4096).optional(),
  height: z.number().min(200).max(4096).optional()
}
const Address = z.url({ protocol: /^https?$/ }).max(4096)
export const WindowInput = z.discriminatedUnion('window', [
  z.strictObject({ window: z.literal('session'), refId: Id, ...place }),
  // The number of a tab that shows the page, or a new one.
  z.strictObject({ window: z.literal('page'), refId: Id, url: Address, title: Label, ...place }),
  z.strictObject({ window: z.literal('file'), path: z.string().trim().min(1).max(4000), ...place })
])
type WindowInput = z.infer<typeof WindowInput>
const sizes = { session: [640, 420], page: [768, 546], file: [560, 480] } as const
const Launch = AgentChoice.optional().catch(undefined)

type Row = { id: string; payload: string }
const mine = (actor: Actor, project?: string) => sql`b.card_type='live_ref' AND b.personal=1
  AND b.created_by=${actor.user.id} AND b.removed_at IS NULL
  ${project ? sql`AND b.project_id=${project}` : sql.empty()}`
async function windows(db: Query, actor: Actor, project?: string) {
  const rows = await db.rows<Row>(
    sql`SELECT b.id,b.payload_json AS payload FROM board_cards b WHERE ${mine(actor, project)}`
  )
  return rows
    .map((r) => ({ id: r.id, payload: JSON.parse(r.payload) as BoardCard['payload'] }))
    .filter((r) => r.payload.refType === 'window')
}
/** The sessions a person keeps on a board, with how each was started. */
export async function sessionsOnBoard(db: Query, actor: Actor, project?: string) {
  const all = await windows(db, actor, project)
  return new Map(
    all.flatMap(({ payload }) =>
      payload.window === 'session' ? [[String(payload.refId), Launch.parse(payload.launch)]] : []
    )
  )
}

/** The web pages a person keeps on the board of this folder. */
export async function pagesOnBoard(db: Query, actor: Actor, project: string) {
  const areaId = actor.areaId ?? 'main'
  return (await windows(db, actor, project)).flatMap(({ payload: p }) =>
    p.window === 'page' && p.areaId === areaId
      ? [{ id: String(p.refId), url: String(p.url), title: String(p.title) }]
      : []
  )
}

/** What a card says about its session at the moment. */
export function sessionLine(s: Pick<WorkSession, 'alive' | 'state' | 'kind'>) {
  if (s.state === 'done') return tr('Finished')
  if (!s.alive) return
  if (s.state === 'working') return tr('Working')
  if (s.state === 'error') return tr('Error')
  if (s.state === 'blocked')
    return s.kind === 'question'
      ? tr('Has a question')
      : s.kind === 'auth'
        ? tr('Login needed')
        : tr('Needs you')
}
export function currentWindow(ctx: Context, actor: Actor, payload: BoardCard['payload']) {
  if (payload.window !== 'session') return payload
  const s = workSessions(ctx)?.known(actor, String(payload.refId))
  if (!s) return payload
  // A plain terminal has no topic of its own.
  const title = s.agent === 'shell' && !s.named ? payload.title : s.title
  return { ...payload, title, status: sessionLine(s) }
}

export async function putWindow(ctx: Context, actor: Actor, project: string, input: WindowInput) {
  const areaId = actor.areaId ?? 'main'
  const { x, y, width = sizes[input.window][0], height = sizes[input.window][1] } = input
  let payload: BoardCard['payload'] = { refType: 'window', window: input.window, areaId }
  if (input.window === 'session') {
    const session = workSessions(ctx)?.known(actor, input.refId)
    const known = session?.projectId === project ? session : undefined
    const { tabs } = await getTabs(ctx.db, actor, project)
    const tab = tabs.find((t) => t.id === input.refId && t.kind === 'terminal')
    if (!known && !tab) fail(404, 'unknown_session')
    payload = {
      ...payload,
      refId: input.refId,
      areaId: known?.areaId ?? areaId,
      title:
        known && (known.agent !== 'shell' || known.named) ? known.title : (tab?.title ?? tr('Terminal')),
      launch: tab?.launch ?? { agent: known?.agent ?? 'shell', model: known?.model }
    }
  } else if (input.window === 'page')
    payload = { ...payload, refId: input.refId, url: input.url, title: input.title }
  else
    payload = {
      ...payload,
      path: input.path,
      title: input.path.split(/[/\\]/).pop()!.slice(0, 200)
    }
  const same = (p: BoardCard['payload']) =>
    p.window === payload.window && p.areaId === payload.areaId
      ? payload.window === 'file'
        ? p.path === payload.path
        : p.refId === payload.refId
      : false
  const result = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project)
    // Taking the same thing out again only moves it, or shows where it is.
    const known = (await windows(tx, actor, project)).find((w) => same(w.payload))
    if (!known)
      return insertCard(tx, actor, project, {
        cardType: 'live_ref',
        payload,
        x,
        y,
        width,
        height,
        personal: true
      })
    if (x !== undefined && y !== undefined)
      await tx.rows(sql`UPDATE board_cards SET x=${x},y=${y},revision=revision+1,
        updated_at=${new Date().toISOString()} WHERE id=${known.id}`)
    return known.id
  })
  if (typeof result === 'string') {
    await ctx.security.publish(audience(actor), {
      type: 'board:changed',
      projectId: project,
      blockId: result
    })
    return { id: result, title: String(payload.title), fresh: false }
  }
  await announceCard(ctx, actor, {
    ...result,
    payload: currentWindow(ctx, actor, result.payload)
  })
  return { id: result.id, title: String(payload.title), fresh: true }
}

/** The number under which a page is already shown, on the board or in a tab. */
export async function shownPage(ctx: Context, actor: Actor, project: string, url: string) {
  const known = (await windows(ctx.db, actor, project)).find(
    (w) =>
      w.payload.window === 'page' &&
      w.payload.url === url &&
      w.payload.areaId === (actor.areaId ?? 'main')
  )
  if (known) return { refId: String(known.payload.refId), title: String(known.payload.title) }
  const { tabs } = await getTabs(ctx.db, actor, project)
  const tab = tabs.find((t) => t.kind === 'web' && t.url === url)
  return tab && { refId: tab.id, title: tab.title }
}

export function installWindows(ctx: Context) {
  const { app } = ctx
  const path = projectRoot + '/windows'
  // Only the PC app has sessions, pages and a work folder to show.
  const local = () => embedded() || fail(404, 'not_found')
  app.post(path, async (req) => {
    local()
    const { actor, projectId } = await access(ctx, req, tr('Taking it out on the canvas'))
    return putWindow(ctx, actor, projectId, WindowInput.parse(req.body))
  })
  // A page moves on by itself while someone reads. Its card remembers where, without
  // becoming a new version of the card that a person may be dragging.
  app.patch(path + '/:id', async (req) => {
    local()
    const { actor, projectId } = await access(ctx, req, tr('Web page on the canvas'))
    const { id } = projectKeys.extend({ id: Id }).parse(req.params)
    const { url, title } = z.strictObject({ url: Address, title: Label }).parse(req.body)
    await ctx.db.transaction(async (tx) => {
      await lockProject(tx, projectId)
      const row = await tx.one<{ payload: string }>(
        sql`SELECT b.payload_json AS payload FROM board_cards b WHERE b.id=${id}
          AND ${mine(actor, projectId)} AND ${visibleCard(actor)}`
      )
      const payload = row && JSON.parse(row.payload)
      if (payload?.refType !== 'window' || payload.window !== 'page') fail(404, 'unknown_card')
      await tx.rows(
        sql`UPDATE board_cards SET payload_json=${JSON.stringify({ ...payload, url, title })} WHERE id=${id}`
      )
    })
    await ctx.security.publish(audience(actor), { type: 'board:changed', projectId, blockId: id })
    return { ok: true }
  })
}
