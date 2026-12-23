import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { due, localDay } from './clock.ts'
import { resolveCheck } from './checks.ts'
import { Id, type Role } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { Registry, type Values } from './registry.ts'
import { costWatchdog } from './worker.ts'

export const production = new Registry([costWatchdog], resolveCheck)
export const bodyLimit = 16 * 1024

export async function state(tx: Query, appId: string): Promise<Values> {
  const rows = await tx.rows<{ key: string; value_json: string }>(
    sql`SELECT key,value_json FROM global_app_kv WHERE app_id=${appId}`
  )
  return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value_json)]))
}

export async function put(tx: Query, appId: string, values: Values, now: Date) {
  for (const [key, value] of Object.entries(values))
    await tx.rows(sql`INSERT INTO global_app_kv(app_id,key,value_json,updated_at)
 VALUES(${appId},${key},${JSON.stringify(value)},${now.toISOString()})
 ON CONFLICT(app_id,key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
}

function readJSON(text: string) {
  // Match the board's serialized payload limit before parsing stored input.
  if (text.length > 160_000) fail(413, 'card_too_large')
  try {
    return JSON.parse(text)
  } catch {
    fail(422, 'unregistered_app')
  }
}

type Row = {
  id: string
  workspace_id: string
  owner_id: string
  slug: string
  name: string
  manifest_json: string
  cron_expr: string
  enabled: number
  last_run_at: string | null
  last_status: string | null
  project_id: string
  source_artifact_id: string
}

function resolve(registry: Registry, row: Row) {
  const entry = registry.resolve(readJSON(row.manifest_json))
  const { manifest } = entry
  if (row.slug !== manifest.id || row.cron_expr !== manifest.schedule || row.name !== manifest.name)
    fail(422, 'unregistered_app')
  return entry
}

function describe(registry: Registry, row: Row) {
  const { manifest } = resolve(registry, row)
  return {
    id: row.id,
    slug: manifest.id,
    name: manifest.name,
    manifest,
    enabled: !!row.enabled,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status
  }
}

// A workspace app runs a snapshot, never the (subsequently editable) source payload.
const apps = sql`FROM global_apps a
 JOIN board_cards c ON c.id=a.source_artifact_id AND c.card_type='artifact'
 JOIN projects p ON p.id=c.project_id AND p.workspace_id=a.workspace_id AND p.archived_at IS NULL`

export async function list(
  registry: Registry,
  tx: Query,
  workspaceId: string,
  { projectId, appId }: { projectId?: string; appId?: string }
) {
  const rows = await tx.rows<Row>(sql`SELECT a.*,c.project_id ${apps} WHERE a.workspace_id=${workspaceId}
 ${projectId ? sql`AND c.project_id=${projectId}` : sql``}
 ${appId ? sql`AND a.id=${appId}` : sql``} ORDER BY a.slug`)
  return rows.map((row) => describe(registry, row))
}

export async function find(registry: Registry, tx: Query, actor: Actor, id: string, write = false) {
  const row = await tx.one<
    Row & { member_role: Role }
  >(sql`SELECT a.*,c.project_id,m.role AS member_role ${apps}
 JOIN workspace_members m ON m.workspace_id=a.workspace_id AND m.user_id=${actor.user.id}
 WHERE a.workspace_id=${actor.workspaceId} AND a.id=${id}
 ${write ? sql`AND m.role<>'guest'` : sql``}
 ${write && tx.dialect === 'pg' ? sql`FOR UPDATE OF a FOR SHARE OF m, c, p` : sql``}`)
  if (!row) fail(404, 'app_not_found')
  return { ...row, entry: resolve(registry, row) }
}

export function changed(ctx: Context, workspaceId: string, appId: string) {
  return ctx.security.publish({ workspaceId }, { type: 'app:changed', appId })
}

export async function promote(
  registry: Registry,
  ctx: Context,
  actor: Actor,
  projectId: string,
  blockId: string
) {
  Id.parse(projectId)
  Id.parse(blockId)
  if (actor.role === 'guest') fail(403, 'forbidden')
  await ctx.security.guard(actor, {
    tier: 1,
    action: 'app.promote',
    label: tr('Make it an app'),
    projectId
  })
  const { workspaceId, user } = actor
  const result = await ctx.db.transaction(async (tx) => {
    const source = await tx.one<{ payload_json: string }>(sql`SELECT c.payload_json FROM board_cards c
 JOIN projects p ON p.id=c.project_id
 JOIN workspace_members m ON m.workspace_id=p.workspace_id
 WHERE c.id=${blockId} AND c.project_id=${projectId} AND c.card_type='artifact' AND c.personal=0 AND c.removed_at IS NULL
 AND p.workspace_id=${workspaceId} AND p.archived_at IS NULL AND m.user_id=${user.id} AND m.role<>'guest'
 ${tx.dialect === 'pg' ? sql`FOR SHARE` : sql``}`)
    if (!source) fail(404, 'artifact_not_found')
    const { manifest, initial } = registry.resolve(readJSON(source.payload_json)?.manifest)
    const id = randomUUID()
    const inserted =
      await tx.one(sql`INSERT INTO global_apps(id,workspace_id,owner_id,slug,name,source_artifact_id,manifest_json,cron_expr)
 VALUES(${id},${workspaceId},${user.id},${manifest.id},${manifest.name},${blockId},${JSON.stringify(manifest)},${manifest.schedule})
 ON CONFLICT(workspace_id,slug) DO NOTHING RETURNING id`)
    if (inserted) await put(tx, id, initial, new Date())
    const row = await tx.one<Row>(
      sql`SELECT a.*,c.project_id ${apps} WHERE a.workspace_id=${workspaceId} AND a.slug=${manifest.id}`
    )
    if (!row || row.source_artifact_id !== blockId) fail(409, 'app_already_registered')
    return describe(registry, row)
  })
  await changed(ctx, workspaceId, result.id)
  return result
}

export async function callTool(
  registry: Registry,
  ctx: Context,
  actor: Actor,
  id: string,
  name: string,
  now = new Date(),
  scheduled = false
) {
  const app = await find(registry, ctx.db, actor, id)
  const tool = app.entry.tools.get(name)
  if (!tool) fail(404, 'tool_not_found')
  if (tool.tier && actor.role === 'guest') fail(403, 'forbidden')
  if (!app.enabled) fail(409, 'app_disabled')
  const minute = new Date(now)
  minute.setUTCSeconds(0, 0)
  function skip(row: Row) {
    return (
      scheduled &&
      (row.owner_id !== actor.user.id ||
        app.entry.scheduledTool !== name ||
        (row.last_run_at !== null && row.last_run_at >= minute.toISOString()))
    )
  }
  if (skip(app)) return
  await ctx.security.guard(actor, {
    action: 'app.' + name,
    tier: tool.tier,
    label: tool.description,
    projectId: app.project_id,
    payload: { appId: id }
  })
  const result = await ctx.db.transaction(async (tx) => {
    const current = await find(registry, tx, actor, id, tool.tier !== 0)
    if (
      !current.enabled ||
      current.project_id !== app.project_id ||
      !isDeepStrictEqual(current.entry.manifest, app.entry.manifest)
    )
      fail(409, 'app_unavailable')
    if (skip(current)) return
    const sample = await current.entry.measure?.(tx, current.project_id, localDay(now))
    const { data, updates } = tool.run({ ...(await state(tx, id)), ...sample }, now)
    if (tool.tier === 1) {
      if (updates) await put(tx, id, updates, now)
      // A delayed manual request must not rewind the scheduler's durable minute claim.
      await tx.rows(
        sql`UPDATE global_apps SET last_run_at=${now.toISOString()},last_status=${data.status} WHERE id=${id}
        AND (last_run_at IS NULL OR last_run_at<=${now.toISOString()})`
      )
    }
    return data
  })
  if (!result) return
  if (tool.tier === 1) await changed(ctx, actor.workspaceId, id)
  // Only trusted tool names and status cross the transcript boundary. No RPC bodies or spend data.
  if (actor.role !== 'guest')
    await ctx.hooks.transcript?.(actor, id, {
      role: 'tool',
      projectId: app.project_id,
      text: name + ' ' + result.status
    })
  return result
}

export async function runScheduledApps(ctx: Context, now: Date, registry = production) {
  const jobs = await ctx.db.rows<{
    manifest_json: string
    id: string
    slug: string
    workspace_id: string
    owner_id: string
    role: Role
    email: string
    name: string
  }>(sql`
 SELECT a.id,a.slug,a.workspace_id,a.owner_id,m.role,u.email,u.name,a.manifest_json FROM global_apps a
 JOIN workspace_members m ON m.workspace_id=a.workspace_id AND m.user_id=a.owner_id
 JOIN users u ON u.id=a.owner_id WHERE a.enabled=1 AND m.role<>'guest'`)
  let count = 0
  for (const job of jobs) {
    const actor: Actor = {
      workspaceId: job.workspace_id,
      user: { id: job.owner_id, name: job.name, email: job.email },
      role: job.role,
      deviceId: 'scheduler'
    }
    try {
      const entry = registry.resolve(readJSON(job.manifest_json))
      if (!due(entry.manifest.schedule, now)) continue
      if (await callTool(registry, ctx, actor, job.id, entry.scheduledTool, now, true)) count++
    } catch {
      ctx.app.log.error({ worker: 'apps' }, 'App execution failed')
    }
  }
  return count
}
