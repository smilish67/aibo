import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { fail, type Module } from '../contract.ts'
import { everyMinute } from './clock.ts'
import { installMcp } from './mcp.ts'
import {
  bodyLimit,
  callTool,
  changed,
  find,
  list,
  promote,
  runScheduledApps,
  production,
  put,
  state
} from './runtime.ts'
import type { Registry } from './registry.ts'

const base = '/api/workspaces/:workspaceId'
const path = base + '/apps'
const workspace = z.object({ workspaceId: Id })
const params = workspace.extend({ id: Id })

export function appsModule(registry: Registry): Module {
  return async (ctx) => {
    const { app, db } = ctx
    ctx.hooks.promote = (actor, projectId, blockId) => promote(registry, ctx, actor, projectId, blockId)
    everyMinute(app, 'apps', (now) => runScheduledApps(ctx, now, registry))
    installMcp(registry, ctx, base + '/mcp')
    installMcp(registry, ctx, path + '/:id/mcp')
    app.get(path, async (req) => {
      const { workspaceId } = workspace.parse(req.params)
      const { projectId } = z.object({ projectId: Id.optional() }).parse(req.query)
      await ctx.security.actor(req, workspaceId, false, projectId)
      return list(registry, db, workspaceId, { projectId })
    })
    app.get(path + '/catalog', async (req) => {
      const { workspaceId } = workspace.parse(req.params)
      await ctx.security.actor(req, workspaceId)
      return registry.catalog()
    })
    app.get(path + '/:id/kv', async (req) => {
      const { workspaceId, id } = params.parse(req.params)
      const actor = await ctx.security.actor(req, workspaceId)
      const { entry } = await find(registry, db, actor, id)
      return entry.widgets(await state(db, id), new Date())
    })
    app.post(path + '/:id/tools/:tool', { bodyLimit }, async (req) => {
      const { workspaceId, id, tool } = params.extend({ tool: Id }).parse(req.params)
      const actor = await ctx.security.actor(req, workspaceId)
      z.strictObject({}).parse(req.body)
      return callTool(registry, ctx, actor, id, tool)
    })

    for (const action of ['kv', 'spend', 'enabled'] as const) {
      app.route({
        bodyLimit,
        method: action === 'spend' ? 'PUT' : 'PATCH',
        url: path + '/:id' + (action === 'enabled' ? '' : '/' + action),
        handler: async (req) => {
          const { workspaceId, id } = params.parse(req.params)
          const actor = await ctx.security.actor(req, workspaceId, true)
          const row = await find(registry, db, actor, id)
          function authorize(current: typeof row) {
            const owner = actor.role === 'owner' && current.member_role === 'owner'
            if (action === 'spend' && !owner) fail(403, 'owner_only')
            if (action === 'enabled' && !owner && current.owner_id !== actor.user.id)
              fail(403, 'forbidden')
          }
          authorize(row)
          const now = new Date()
          const enabled =
            action === 'enabled' ? z.strictObject({ enabled: z.boolean() }).parse(req.body) : undefined
          const updates =
            action === 'kv'
              ? row.entry.settings.parse(req.body)
              : action === 'spend'
                ? (row.entry.spend?.(req.body, now) ?? fail(404, 'unsupported_app'))
                : {}
          await ctx.security.guard(actor, {
            tier: 1,
            action: 'app.' + action,
            label: '전역 앱 설정 변경',
            projectId: row.project_id
          })
          const result = await db.transaction(async (tx) => {
            const current = await find(registry, tx, actor, id, true)
            if (current.entry !== row.entry || current.project_id !== row.project_id)
              fail(409, 'app_unavailable')
            authorize(current)
            if (enabled) {
              await tx.rows(
                sql`UPDATE global_apps SET enabled=${Number(enabled.enabled)} WHERE id=${id}`
              )
              return enabled
            }
            if (!current.enabled) fail(409, 'app_disabled')
            const values = current.entry.widgets({ ...(await state(tx, id)), ...updates }, now)
            await put(tx, id, { ...updates, ...values }, now)
            return values
          })
          await changed(ctx, workspaceId, id)
          return result
        }
      })
    }
  }
}

export const installApps = appsModule(production)
