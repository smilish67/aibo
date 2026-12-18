import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { fail, type Module } from '../contract.ts'
import { everyMinute, localDay } from './clock.ts'
import { installMcp } from './mcp.ts'
import { callTool, changed, find, list, promote, runScheduledApps } from './runtime.ts'
import { put, settings, spend, widgets } from './worker.ts'

const base = '/api/workspaces/:workspaceId'
const path = base + '/apps'
const workspace = z.object({ workspaceId: Id })
const params = workspace.extend({ id: Id })
export const installApps: Module = async (ctx) => {
  const { app, db } = ctx
  ctx.hooks.promote = (actor, projectId, blockId) => promote(ctx, actor, projectId, blockId)
  everyMinute(app, 'apps', (now) => runScheduledApps(ctx, now))
  installMcp(ctx, base + '/mcp')
  installMcp(ctx, path + '/:id/mcp')
  app.get(path, async (req) => {
    const { workspaceId } = workspace.parse(req.params)
    const { projectId } = z.object({ projectId: Id.optional() }).parse(req.query)
    await ctx.security.actor(req, workspaceId, false, projectId)
    return list(db, workspaceId, projectId)
  })
  app.get(path + '/:id/kv', async (req) => {
    const { workspaceId, id } = params.parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId)
    await find(db, actor, id)
    return widgets(db, id, new Date())
  })
  app.post(path + '/:id/tools/:tool', async (req) => {
    const { workspaceId, id, tool } = params.extend({ tool: Id }).parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId)
    z.strictObject({}).parse(req.body)
    return callTool(ctx, actor, id, tool)
  })

  for (const action of ['kv', 'spend', 'enabled'] as const) {
    app.route({
      method: action === 'spend' ? 'PUT' : 'PATCH',
      url: path + '/:id' + (action === 'enabled' ? '' : '/' + action),
      handler: async (req) => {
        const { workspaceId, id } = params.parse(req.params)
        const actor = await ctx.security.actor(req, workspaceId, true)
        const row = await find(db, actor, id)
        if (action === 'spend' && actor.role !== 'owner') fail(403, 'owner_only')
        if (action === 'enabled' && actor.role !== 'owner' && row.owner_id !== actor.user.id)
          fail(403, 'forbidden')
        const now = new Date()
        const input =
          action === 'kv'
            ? settings.parse(req.body)
            : action === 'spend'
              ? spend.parse(req.body)
              : z.strictObject({ enabled: z.boolean() }).parse(req.body)
        if ('date' in input && input.date !== localDay(now)) fail(400, 'wrong_day')
        await ctx.security.guard(actor, {
          tier: 1,
          action: 'app.' + action,
          label: '전역 앱 설정 변경',
          projectId: row.project_id
        })
        const result = await db.transaction(async (tx) => {
          const current = await find(tx, actor, id, true)
          if ('enabled' in input) {
            await tx.rows(sql`UPDATE global_apps SET enabled=${Number(input.enabled)} WHERE id=${id}`)
            return input
          }
          if (!current.enabled) fail(409, 'app_disabled')
          if ('date' in input) await put(tx, id, 'snapshot', input, now)
          else await put(tx, id, 'daily_limit_usd', input.daily_limit_usd, now)
          const values = await widgets(tx, id, now)
          await put(tx, id, 'spend_ratio', values.spend_ratio, now)
          return values
        })
        await changed(ctx, workspaceId, id)
        return result
      }
    })
  }
}
