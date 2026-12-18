import { randomUUID } from 'node:crypto'
import { Id, type Role } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { due } from './clock.ts'
import { metrics, put, registered, tools, watchdog } from './worker.ts'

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

function describe(row: Row) {
  const manifest = registered(JSON.parse(row.manifest_json))
  if (row.slug !== manifest.id || row.cron_expr !== manifest.schedule) fail(422, 'unregistered_app')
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
const apps = sql`SELECT a.*,c.project_id FROM global_apps a
 JOIN board_cards c ON c.id=a.source_artifact_id AND c.card_type='artifact'
 JOIN projects p ON p.id=c.project_id AND p.workspace_id=a.workspace_id AND p.archived_at IS NULL`

export async function list(tx: Query, workspaceId: string, projectId?: string) {
  const rows = await tx.rows<Row>(sql`${apps} WHERE a.workspace_id=${workspaceId}
 ${projectId ? sql`AND c.project_id=${projectId}` : sql``} ORDER BY a.slug`)
  return rows.map(describe)
}

export async function find(tx: Query, actor: Actor, id: string, write = false) {
  const row = await tx.one<Row>(sql`${apps}
 JOIN workspace_members m ON m.workspace_id=a.workspace_id AND m.user_id=${actor.user.id}
 WHERE a.workspace_id=${actor.workspaceId} AND a.id=${id}
 ${write ? sql`AND m.role<>'guest'` : sql``}
 ${write && tx.dialect === 'pg' ? sql`FOR UPDATE OF a` : sql``}`)
  if (!row) fail(404, 'app_not_found')
  describe(row)
  return row
}

export function changed(ctx: Context, workspaceId: string, appId: string) {
  return ctx.security.publish({ workspaceId }, { type: 'app:changed', appId })
}

export async function promote(ctx: Context, actor: Actor, projectId: string, blockId: string) {
  Id.parse(projectId)
  Id.parse(blockId)
  if (actor.role === 'guest') fail(403, 'forbidden')
  await ctx.security.guard(actor, { tier: 1, action: 'app.promote', label: '전역 앱 승격', projectId })
  const { workspaceId, user } = actor
  const result = await ctx.db.transaction(async (tx) => {
    const source = await tx.one<{ payload_json: string }>(sql`SELECT c.payload_json FROM board_cards c
 JOIN projects p ON p.id=c.project_id
 JOIN workspace_members m ON m.workspace_id=p.workspace_id
 WHERE c.id=${blockId} AND c.project_id=${projectId} AND c.card_type='artifact'
 AND p.workspace_id=${workspaceId} AND p.archived_at IS NULL AND m.user_id=${user.id} AND m.role<>'guest'
 ${tx.dialect === 'pg' ? sql`FOR SHARE` : sql``}`)
    if (!source) fail(404, 'artifact_not_found')
    const manifest = registered(JSON.parse(source.payload_json)?.manifest)
    const id = randomUUID()
    const inserted =
      await tx.one(sql`INSERT INTO global_apps(id,workspace_id,owner_id,slug,name,source_artifact_id,manifest_json,cron_expr)
 VALUES(${id},${workspaceId},${user.id},${manifest.id},${manifest.name},${blockId},${JSON.stringify(manifest)},${manifest.schedule})
 ON CONFLICT(workspace_id,slug) DO NOTHING RETURNING id`)
    if (inserted) {
      const now = new Date()
      await put(tx, id, 'daily_limit_usd', 50, now)
      await put(tx, id, 'spend_ratio', null, now)
    }
    const row = await tx.one<Row>(
      sql`${apps} WHERE a.workspace_id=${workspaceId} AND a.slug=${manifest.id}`
    )
    if (!row || row.source_artifact_id !== blockId) fail(409, 'app_already_registered')
    return describe(row)
  })
  await changed(ctx, workspaceId, result.id)
  return result
}

export async function callTool(
  ctx: Context,
  actor: Actor,
  id: string,
  name: string,
  now = new Date(),
  scheduled = false
) {
  const tool = tools.get(name)
  if (!tool) fail(404, 'tool_not_found')
  if (tool.tier && actor.role === 'guest') fail(403, 'forbidden')
  const app = await find(ctx.db, actor, id)
  if (!app.enabled) fail(409, 'app_disabled')
  const minute = new Date(now)
  minute.setUTCSeconds(0, 0)
  function skip(row: Row) {
    return (
      scheduled &&
      (row.owner_id !== actor.user.id ||
        !due(row.cron_expr, now) ||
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
    const current = await find(tx, actor, id, tool.tier !== 0)
    if (!current.enabled || current.project_id !== app.project_id) fail(409, 'app_unavailable')
    if (skip(current)) return
    const data = await metrics(tx, id, now)
    if (tool.tier === 1) {
      await put(tx, id, 'spend_ratio', data.spend_ratio, now)
      await tx.rows(
        sql`UPDATE global_apps SET last_run_at=${now.toISOString()},last_status=${data.status} WHERE id=${id}`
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

export async function runScheduledApps(ctx: Context, now: Date) {
  if (!due(watchdog.schedule, now)) return 0
  const jobs = await ctx.db.rows<{
    id: string
    workspace_id: string
    owner_id: string
    role: Role
    email: string
    name: string
  }>(sql`
 SELECT a.id,a.workspace_id,a.owner_id,m.role,u.email,u.name FROM global_apps a
 JOIN workspace_members m ON m.workspace_id=a.workspace_id AND m.user_id=a.owner_id
 JOIN users u ON u.id=a.owner_id WHERE a.enabled=1 AND m.role<>'guest' AND a.slug=${watchdog.id}`)
  let count = 0
  for (const job of jobs) {
    const actor: Actor = {
      workspaceId: job.workspace_id,
      user: { id: job.owner_id, name: job.name, email: job.email },
      role: job.role,
      deviceId: 'scheduler'
    }
    try {
      if (await callTool(ctx, actor, job.id, 'run_cost_check', now, true)) count++
    } catch {
      ctx.app.log.error({ worker: 'apps' }, 'App execution failed')
    }
  }
  return count
}
