import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Color, Id, Label, SessionAnchor, TabSpace } from '@aibo/protocol'
import { everyWay, tr, word } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, type Context, fail } from '../contract.ts'
import { access, projectRoot, projectKeys, lockProject, audience } from './access.ts'
import { anchorPayload, announceCard, insertCard } from './board.ts'

const path = projectRoot + '/anchors'
const anchors = sql`SELECT id,project_id AS "projectId",title,goal_prompt AS "goalPrompt",color_accent AS "colorAccent",owned_tab_ids_json AS "ownedTabIds",status,created_at AS "createdAt",closed_at AS "closedAt" FROM session_anchors`
const parse = (row: Record<string, unknown>) =>
  SessionAnchor.parse({ ...row, ownedTabIds: JSON.parse(String(row.ownedTabIds)) })
const key = projectKeys.extend({ anchorId: Id })
const input = z.strictObject({
  title: Label,
  goalPrompt: z.string().trim().min(1).max(32768),
  colorAccent: Color.optional()
})
const colors = ['#818cf8', '#22d3ee', '#fbbf24', '#34d399', '#a78bfa', '#fb7185']

async function owned(tx: Query, a: Actor, p: string) {
  return (
    await tx.rows(
      sql`${anchors} WHERE user_id=${a.user.id} AND project_id=${p} AND area_id=${a.areaId ?? 'main'} ORDER BY created_at DESC,id`
    )
  ).map(parse)
}
export async function anchor(tx: Query, a: Actor, p: string, id: string) {
  const row = await tx.one(
    sql`${anchors} WHERE id=${id} AND user_id=${a.user.id} AND project_id=${p} AND area_id=${a.areaId ?? 'main'}`
  )
  if (!row) fail(404, 'unknown_anchor')
  return parse(row)
}
/** A tab that nobody has named says what it is, in the language of whoever looks. */
const plain: { [kind: string]: string } = {
  board: word('Board'),
  web: word('Web browser'),
  terminal: word('Terminal'),
  vm: word('Remote VM')
}
const inWords = (tab: TabSpace['tabs'][number]) =>
  plain[tab.kind] && everyWay(plain[tab.kind]).includes(tab.title)
    ? { ...tab, title: tr(plain[tab.kind]) }
    : tab
export async function getTabs(tx: Query, a: Actor, p: string): Promise<TabSpace> {
  const row =
    a.areaId && a.areaId !== 'main'
      ? await tx.one(
          sql`SELECT tabs_json,active_tab_id FROM project_areas WHERE project_id=${p} AND user_id=${a.user.id} AND id=${a.areaId}`
        )
      : await tx.one(
          sql`SELECT tabs_json,active_tab_id FROM project_tab_spaces WHERE project_id=${p} AND user_id=${a.user.id}`
        )
  if (!row?.tabs_json)
    return {
      projectId: p,
      tabs: [{ id: 'board', title: tr('Board'), kind: 'board' }],
      activeTabId: 'board'
    }
  const space = TabSpace.parse({
    projectId: p,
    tabs: JSON.parse(String(row.tabs_json)),
    activeTabId: row.active_tab_id
  })
  return { ...space, tabs: space.tabs.map(inWords) }
}
export async function saveTabs(tx: Query, a: Actor, p: string, space: TabSpace) {
  if (space.projectId !== p) fail(400, 'invalid_project')
  const all = await owned(tx, a, p)
  for (const tab of space.tabs)
    if (tab.anchorId && !all.find((v) => v.id === tab.anchorId && v.status !== 'archived'))
      fail(400, 'invalid_anchor')
  for (const row of all) {
    const next = space.tabs.filter((t) => t.anchorId === row.id).map((t) => t.id)
    if (JSON.stringify(row.ownedTabIds) !== JSON.stringify(next))
      await tx.rows(
        sql`UPDATE session_anchors SET owned_tab_ids_json=${JSON.stringify(next)} WHERE id=${row.id}`
      )
  }
  if (a.areaId && a.areaId !== 'main') {
    if (
      !(await tx.one(sql`UPDATE project_areas SET tabs_json=${JSON.stringify(space.tabs)},active_tab_id=${space.activeTabId}
      WHERE project_id=${p} AND user_id=${a.user.id} AND id=${a.areaId} RETURNING id`))
    )
      fail(404, 'area_not_found')
    return space
  }
  await tx.rows(sql`INSERT INTO project_tab_spaces (id,project_id,user_id,tabs_json,active_tab_id)
    VALUES (${randomUUID()},${p},${a.user.id},${JSON.stringify(space.tabs)},${space.activeTabId})
    ON CONFLICT(project_id,user_id) DO UPDATE SET tabs_json=excluded.tabs_json,active_tab_id=excluded.active_tab_id,updated_at=${new Date().toISOString()}`)
  return space
}
export async function createAnchor(
  ctx: Context,
  a: Actor,
  p: string,
  fields: z.infer<typeof input>,
  id = randomUUID() as string,
  source?: { issueId: string }
) {
  const result = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    input.parse(fields)
    const accent = fields.colorAccent ?? colors[(await owned(tx, a, p)).length % colors.length]!
    const inserted =
      await tx.one(sql`INSERT INTO session_anchors(id,project_id,user_id,title,goal_prompt,color_accent,status,area_id)
      VALUES(${id},${p},${a.user.id},${fields.title},${fields.goalPrompt},${accent},'active',${a.areaId ?? 'main'}) ON CONFLICT(id) DO NOTHING RETURNING id`)
    const entry = await anchor(tx, a, p, id)
    if (!inserted) {
      if (entry.goalPrompt !== fields.goalPrompt) fail(409, 'idempotency_conflict')
      return { entry }
    }
    const card = await insertCard(tx, a, p, {
      id,
      cardType: 'anchor',
      payload: { ...anchorPayload(entry), ...(source ? { reviewIssueId: source.issueId } : {}) }
    })
    return { entry, card }
  })
  if (result.card) await announceCard(ctx, a, result.card)
  return result.entry
}
export async function changeStatus(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  status: SessionAnchor['status']
) {
  const result = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const prev = await anchor(tx, a, p, id)
    if (prev.status === 'archived' && status !== 'archived') fail(409, 'archived_anchor')
    if (prev.status === 'completed' && !['completed', 'archived'].includes(status))
      fail(409, 'completed_anchor')
    if (
      await tx.one(
        sql`SELECT id FROM auth_challenges WHERE anchor_id=${id} AND consumed_at IS NULL AND expires_at>${new Date().toISOString()}`
      )
    )
      fail(409, 'challenge_pending')
    const closedAt = ['completed', 'archived'].includes(status)
      ? (prev.closedAt ?? new Date().toISOString())
      : null
    if (status === 'archived' && prev.ownedTabIds.length) fail(409, 'close_tabs_first')
    await tx.rows(sql`UPDATE session_anchors SET status=${status},closed_at=${closedAt} WHERE id=${id}`)
    return { ...prev, status, closedAt }
  })
  const owner = audience(a)
  const areaId = a.areaId ?? 'main'
  await ctx.security.publish(owner, {
    type: 'anchor:updated',
    projectId: p,
    areaId,
    anchorId: id,
    status
  })
  await ctx.security.publish(owner, { type: 'board:changed', projectId: p, areaId, blockId: id })
  return result
}
/** Called after a person saved the tabs of a project. */
type Saved = (a: Actor, p: string, space: TabSpace) => void
const listeners = new WeakMap<Context, Saved[]>()
/** Hears which tabs a person keeps, each time a window saves them. */
export function onTabsSaved(ctx: Context, listener: Saved) {
  listeners.set(ctx, [...(listeners.get(ctx) ?? []), listener])
}
export function installTabs(ctx: Context) {
  const { app, db } = ctx
  app.get(projectRoot + '/tabs', async (req) => {
    const { actor, projectId } = await access(ctx, req)
    return getTabs(db, actor, projectId)
  })
  app.put(projectRoot + '/tabs', async (req) => {
    const { actor, projectId } = await access(ctx, req)
    // Tab layouts only affect their owner, including a read-only workspace guest.
    const value = TabSpace.parse(req.body)
    const saved = await db.transaction(async (tx) => {
      await lockProject(tx, projectId)
      return saveTabs(tx, actor, projectId, value)
    })
    for (const tell of listeners.get(ctx) ?? []) tell(actor, projectId, saved)
    return saved
  })
  app.get(path, async (req) => {
    const { actor, projectId } = await access(ctx, req)
    return owned(db, actor, projectId)
  })
  app.patch(path + '/:anchorId', async (req) => {
    const { actor, projectId } = await access(ctx, req, tr('Change the state of a session'))
    const { anchorId } = key.parse(req.params)
    const { status } = z.strictObject({ status: z.enum(['completed', 'archived']) }).parse(req.body)
    return changeStatus(ctx, actor, projectId, anchorId, status)
  })
  app.post(path + '/:anchorId/close-tabs', async (req) => {
    const { actor, projectId } = await access(ctx, req, tr('Close the tab of a finished session'))
    const { anchorId } = key.parse(req.params)
    return db.transaction(async (tx) => {
      await lockProject(tx, projectId)
      const row = await anchor(tx, actor, projectId, anchorId)
      if (row.status !== 'completed') fail(409, 'anchor_not_completed')
      const current = await getTabs(tx, actor, projectId)
      const tabs = current.tabs.filter((t) => t.anchorId !== anchorId)
      return saveTabs(tx, actor, projectId, {
        projectId,
        tabs,
        activeTabId: tabs.some((t) => t.id === current.activeTabId) ? current.activeTabId : tabs[0]!.id
      })
    })
  })
  app.post(path + '/:anchorId/takeover', async (req) => {
    const { actor, projectId } = await access(ctx, req, tr('Hand control to the person'))
    const { anchorId } = key.parse(req.params)
    const { tabId } = z.strictObject({ tabId: Id }).parse(req.body)
    const target = (await getTabs(db, actor, projectId)).tabs.find(
      (t) => t.id === tabId && t.anchorId === anchorId
    )
    if (!target) fail(404, 'unknown_tab')
    const row = await changeStatus(ctx, actor, projectId, anchorId, 'waiting_approval')
    await ctx.security.publish(audience(actor), {
      type: 'anchor:takeover',
      areaId: actor.areaId ?? 'main',
      projectId,
      anchorId,
      tabId,
      url: target.url
    })
    return row
  })
  app.post(path + '/:anchorId/return', async (req) => {
    const { actor, projectId } = await access(ctx, req, tr('Give control back'))
    const { anchorId } = key.parse(req.params)
    const current = await anchor(db, actor, projectId, anchorId)
    if (current.status === 'waiting_2fa') fail(409, 'verification_needed')
    return changeStatus(ctx, actor, projectId, anchorId, 'active')
  })
}
