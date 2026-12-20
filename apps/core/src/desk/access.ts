import { z } from 'zod'
import { Id } from '@aibo/protocol'
import type { FastifyRequest } from 'fastify'
import { fail, type Actor, type Context } from '../contract.ts'
import { sql, type Query } from '../../db/connect.ts'

export const projectRoot = '/api/workspaces/:workspaceId/projects/:projectId'
export const projectKeys = z.object({ workspaceId: Id, projectId: Id })
export type DeskAction = string | { action: 'document.edit'; label: string }
export async function access(ctx: Context, req: FastifyRequest, action?: DeskAction) {
  const { workspaceId, projectId } = projectKeys.parse(req.params)
  const actor = await ctx.security.actor(req, workspaceId, !!action, projectId)
  if (
    !(await ctx.db.one(
      sql`SELECT id FROM projects WHERE workspace_id=${workspaceId} AND id=${projectId} AND archived_at IS NULL`
    ))
  )
    fail(404, 'project_not_found')
  if (action) {
    const operation = typeof action === 'string' ? { action: 'project.edit', label: action } : action
    await ctx.security.guard(actor, { tier: 1, ...operation, projectId })
  }
  const { area } = z.object({ area: Id.optional() }).parse(req.query)
  return { actor: await inArea(ctx, actor, projectId, area), projectId, workspaceId }
}
export async function inArea(
  ctx: Context,
  actor: Actor,
  projectId: string,
  area?: string
): Promise<Actor> {
  if (area && area !== 'main') {
    if (
      !(await ctx.db.one(sql`SELECT id FROM project_areas WHERE project_id=${projectId}
      AND user_id=${actor.user.id} AND id=${area}`))
    )
      fail(404, 'area_not_found')
    return { ...actor, areaId: area }
  }
  return actor
}
export const audience = (a: Actor) => ({ workspaceId: a.workspaceId, userId: a.user.id })
export async function lockProject(tx: Query, p: string) {
  if (tx.dialect === 'pg') await tx.one(sql`SELECT id FROM projects WHERE id=${p} FOR UPDATE`)
}
