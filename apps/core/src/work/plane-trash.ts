import { z } from 'zod'
import { ServerEvent } from '@aibo/protocol'
import { randomUUID } from 'node:crypto'
import { tr, word } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, type Context, fail } from '../contract.ts'
import { actor, existing, list, lock, params, project } from './common.ts'

type CatalogKind = 'cycles' | 'modules' | 'labels'
type Kind = CatalogKind | 'issues'
type Entry = { id: string; projectId: string; kind: Kind; targetId: string; label: string }
type Snapshot = { item: Record<string, string | null>; members: string[]; skipped: number }
const names = {
  cycles: word('Cycle'),
  modules: word('Module'),
  labels: word('Label'),
  issues: word('Issue')
}
const membership = { cycles: 'cycleId', modules: 'moduleId', labels: 'labelIds' } as const
const column = (kind: 'cycles' | 'modules') =>
  sql.identifier(kind === 'cycles' ? 'cycle_id' : 'module_id')

// Always lock project before any issue, catalog or trash row. SQLite's
// BEGIN IMMEDIATE already serializes the full transaction.
export async function lockProject(tx: Query, a: Actor, id: string) {
  await existing(
    tx,
    sql`SELECT id FROM projects WHERE id=${id} AND workspace_id=${a.workspaceId} AND archived_at IS NULL${lock(tx)}`
  )
  if (
    !(await tx.one(
      sql`SELECT 1 FROM workspace_members WHERE workspace_id=${a.workspaceId} AND user_id=${a.user.id} AND role<>'guest'${tx.dialect === 'pg' ? sql` FOR SHARE` : sql.empty()}`
    ))
  )
    fail(403, 'forbidden')
}
export async function lockIssueProject(tx: Query, a: Actor, id: string) {
  const row = await existing<{ projectId: string }>(
    tx,
    sql`SELECT i.project_id AS "projectId" FROM active_issues i JOIN projects p ON p.id=i.project_id WHERE i.id=${id} AND p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL`
  )
  await lockProject(tx, a, row.projectId)
}
async function notice(ctx: Context, a: Actor, projectId: string, kind: Kind, restore = false) {
  await ctx.security.guard(a, {
    projectId,
    tier: 1,
    action: restore ? 'work.restore' : 'work.trash',
    label: tr(names[kind]) + (restore ? tr(' · restore') : tr(' · move to the trash'))
  })
}
async function store(
  tx: Query,
  a: Actor,
  projectId: string,
  kind: Kind,
  id: string,
  label: string,
  snapshot?: Snapshot
) {
  const trashId = randomUUID()
  await tx.rows(sql`INSERT INTO work_trash(id,project_id,kind,target_id,label,actor_id,snapshot_json)
    VALUES(${trashId},${projectId},${kind},${id},${label},${a.user.id},${JSON.stringify(snapshot ?? {})})`)
  return { id, trashId }
}
// The SQLite text index has a legacy trigger that indexes every UPDATE.
// Keep hidden rows out of the index as well as out of active_issues.
async function hideFromIndex(tx: Query, p: string) {
  if (tx.dialect === 'sqlite')
    await tx.rows(
      sql`DELETE FROM issues_fts WHERE id IN (SELECT target_id FROM work_trash WHERE project_id=${p} AND kind='issues')`
    )
}
async function publish(ctx: Context, a: Actor, projectId: string, issueId: string) {
  await ctx.security.publish(
    { workspaceId: a.workspaceId },
    { type: 'issue:changed', projectId, issueId }
  )
}
export async function catalogChanged(ctx: Context, a: Actor, projectId: string) {
  const event = ServerEvent.safeParse({ type: 'project:changed', projectId })
  if (event.success) await ctx.security.publish({ workspaceId: a.workspaceId }, event.data)
}
export async function trashIssue(ctx: Context, a: Actor, projectId: string, id: string) {
  await notice(ctx, a, projectId, 'issues')
  const result = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, a, projectId)
    const row = await existing<{ title: string; key: string }>(
      tx,
      sql`SELECT title,issue_key AS "key" FROM active_issues WHERE project_id=${projectId} AND id=${id}${lock(tx)}`
    )
    const deleted = await store(tx, a, projectId, 'issues', id, row.key + ' · ' + row.title)
    await existing(
      tx,
      sql`UPDATE issues SET trash_id=${deleted.trashId} WHERE project_id=${projectId} AND id=${id} AND trash_id IS NULL RETURNING id`
    )
    if (tx.dialect === 'sqlite') await tx.rows(sql`DELETE FROM issues_fts WHERE id=${id}`)
    return deleted
  })
  await publish(ctx, a, projectId, id)
  return result
}

// Catalog tables have required foreign keys. Move the complete row and
// its memberships into the transaction's trash record before unlinking.
// Include hidden issues too, so restore order does not change the graph.
export async function trashCatalog(ctx: Context, a: Actor, p: string, kind: CatalogKind, id: string) {
  await notice(ctx, a, p, kind)
  const table = sql.identifier(kind)
  const removed = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, a, p)
    const item = await existing<Snapshot['item']>(
      tx,
      sql`SELECT * FROM ${table} WHERE project_id=${p} AND id=${id}${lock(tx)}`
    )
    const rows =
      kind === 'labels'
        ? await tx.rows<{ id: string }>(
            sql`SELECT issue_id AS id FROM issue_labels WHERE project_id=${p} AND label_id=${id}`
          )
        : await tx.rows<{ id: string }>(
            sql`UPDATE issues SET ${column(kind)}=NULL WHERE project_id=${p} AND ${column(kind)}=${id} RETURNING id`
          )
    const result = await store(tx, a, p, kind, id, item.name!, {
      item,
      members: rows.map((row) => row.id),
      skipped: 0
    })
    await existing(tx, sql`DELETE FROM ${table} WHERE project_id=${p} AND id=${id} RETURNING id`)
    if (kind !== 'labels' && rows.length) await hideFromIndex(tx, p)
    return result
  })
  await catalogChanged(ctx, a, p)
  return removed
}

// Explicit replacement (including clearing an already empty field) takes
// precedence over any older Undo. Unrelated field edits remain independent.
export async function forgetMemberships(tx: Query, p: string, id: string, patch: object) {
  const kinds = Object.entries(membership)
    .filter(([, key]) => key in patch)
    .map(([k]) => k)
  if (!kinds.length) return
  const rows = await tx.rows<{ id: string; snapshot: string }>(
    sql`SELECT id,snapshot_json AS snapshot FROM work_trash WHERE project_id=${p} AND kind IN (${list(kinds)}) AND snapshot_json LIKE ${'%' + JSON.stringify(id) + '%'}`
  )
  for (const row of rows) {
    const snapshot = JSON.parse(row.snapshot) as Snapshot
    if (!snapshot.members.includes(id)) continue
    snapshot.members = snapshot.members.filter((member) => member !== id)
    snapshot.skipped++
    await tx.rows(
      sql`UPDATE work_trash SET snapshot_json=${JSON.stringify(snapshot)} WHERE project_id=${p} AND id=${row.id}`
    )
  }
}

async function restoreCatalog(
  tx: Query,
  a: Actor,
  p: string,
  kind: CatalogKind,
  id: string,
  snapshot: Snapshot
) {
  const { item, members } = snapshot
  let skipped = snapshot.skipped
  const table = sql.identifier(kind)
  if (await tx.one(sql`SELECT id FROM ${table} WHERE project_id=${p} AND name=${item.name}`))
    fail(409, 'trash_name_conflict')
  if (kind === 'cycles')
    await tx.rows(
      sql`INSERT INTO cycles(id,project_id,name,start_date,end_date,status) VALUES(${id},${p},${item.name},${item.start_date},${item.end_date},${item.status})`
    )
  else if (kind === 'labels')
    await tx.rows(
      sql`INSERT INTO labels(id,project_id,name,color) VALUES(${id},${p},${item.name},${item.color})`
    )
  else {
    const lead =
      item.lead_id &&
      (await tx.one(
        sql`SELECT 1 FROM workspace_members WHERE workspace_id=${a.workspaceId} AND user_id=${item.lead_id}`
      ))
        ? item.lead_id
        : null
    if (item.lead_id && !lead) skipped++
    await tx.rows(
      sql`INSERT INTO modules(id,project_id,name,description,lead_id) VALUES(${id},${p},${item.name},${item.description},${lead})`
    )
  }
  for (let i = 0; i < members.length; i += 400) {
    const batch = members.slice(i, i + 400)
    const ids = list(batch)
    const linked =
      kind === 'labels'
        ? await tx.rows(sql`INSERT INTO issue_labels(project_id,issue_id,label_id)
        SELECT project_id,id,${id} FROM issues i WHERE project_id=${p} AND id IN (${ids})
        AND (SELECT count(*) FROM issue_labels l WHERE l.issue_id=i.id)<64 RETURNING issue_id`)
        : await tx.rows(
            sql`UPDATE issues SET ${column(kind)}=${id} WHERE project_id=${p} AND id IN (${ids}) AND ${column(kind)} IS NULL RETURNING id`
          )
    skipped += batch.length - linked.length
  }
  if (kind !== 'labels' && members.length) await hideFromIndex(tx, p)
  return skipped
}
const fields = sql`id,project_id AS "projectId",kind,target_id AS "targetId",label,actor_id AS "actorId",deleted_at AS "deletedAt"`
export function installTrash(ctx: Context) {
  const path = project + '/trash'
  ctx.app.get(path, async (req) => {
    const a = await actor(ctx, req)
    if (a.role === 'guest') fail(403, 'forbidden')
    return ctx.db.rows(
      sql`SELECT ${fields} FROM work_trash WHERE project_id=${params(req).projectId} ORDER BY deleted_at DESC,id`
    )
  })
  ctx.app.post(path + '/:trashId/restore', async (req) => {
    const a = await actor(ctx, req)
    z.strictObject({}).parse(req.body ?? {})
    const { projectId, trashId } = params(req)
    return restoreTrash(ctx, a, projectId, trashId)
  })
}
export async function restoreTrash(ctx: Context, a: Actor, p: string, trashId: string) {
  const scope = sql`project_id=${p} AND id=${trashId}`
  const entry = await existing<Entry>(ctx.db, sql`SELECT ${fields} FROM work_trash WHERE ${scope}`)
  await notice(ctx, a, p, entry.kind, true)
  const result = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, a, p)
    const {
      targetId: id,
      kind,
      snapshot
    } = await existing<Entry & { snapshot: string }>(
      tx,
      sql`SELECT ${fields},snapshot_json AS snapshot FROM work_trash WHERE ${scope}${lock(tx)}`
    )
    let skipped = 0
    if (kind === 'issues') {
      await existing(
        tx,
        sql`UPDATE issues SET trash_id=NULL WHERE project_id=${p} AND id=${id} AND trash_id=${trashId} RETURNING id`
      )
    } else skipped = await restoreCatalog(tx, a, p, kind, id, JSON.parse(snapshot))
    await existing(tx, sql`DELETE FROM work_trash WHERE ${scope} RETURNING id`)
    return { id, trashId, kind, skipped }
  })
  if (result.kind === 'issues') await publish(ctx, a, p, result.id)
  else await catalogChanged(ctx, a, p)
  return result
}
