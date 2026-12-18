import { createHash } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { actor, base, now, params } from './common.ts'

const resources = z.enum(['issues', 'labels', 'modules', 'cycles'])
// The gate stores a digest of the request body. Put the server-selected
// resource in the action so an inbox can resolve it after a page reload.
// The guard still compares the full device ID and payload before consuming.
function prefix(a: Actor) {
  const login = createHash('sha256').update(a.deviceId).digest('hex').slice(0, 32)
  return 'plane.delete/' + login + '/'
}
export function installPlaneApprovals(ctx: Context) {
  ctx.app.get(base + '/plane-approvals/:approvalId', async (req) => {
    const a = await actor(ctx, req)
    const { approvalId } = params(req)
    if (a.role === 'guest') return { ready: false }
    const row = await ctx.db.one<{ action: string; projectId: string }>(sql`
      SELECT a.action,a.project_id AS "projectId" FROM approvals a
      JOIN projects p ON p.workspace_id=a.workspace_id AND p.id=a.project_id
      WHERE a.id=${approvalId} AND a.workspace_id=${a.workspaceId} AND a.user_id=${a.user.id}
      AND p.archived_at IS NULL AND a.status='approved' AND a.expires_at>${now()}`)
    const start = prefix(a)
    if (!row?.action.startsWith(start)) return { ready: false }
    const parts = row.action.slice(start.length).split('/')
    if (parts.length !== 2 || !resources.safeParse(parts[0]).success || !Id.safeParse(parts[1]).success)
      return { ready: false }
    return {
      ready: true,
      approvalId,
      userId: a.user.id,
      workspaceId: a.workspaceId,
      projectId: row.projectId,
      action: 'plane.delete',
      method: 'DELETE',
      kind: parts[0],
      targetId: parts[1]
    }
  })
}
export async function approveDeletion(
  ctx: Context,
  req: FastifyRequest,
  a: Actor,
  projectId: string,
  kind: string,
  id: string,
  label: string
) {
  const { approvalId } = z.object({ approvalId: Id.optional() }).parse(req.query)
  const action = prefix(a) + resources.parse(kind) + '/' + Id.parse(id)
  const project = await ctx.db.one<{ prefix: string }>(sql`SELECT key_prefix AS prefix FROM projects
    WHERE id=${projectId} AND workspace_id=${a.workspaceId} AND archived_at IS NULL`)
  if (!project) fail(404, 'project_not_found')
  const description = Array.from(
    '승인 즉시 실행 · [' + project.prefix + '] ' + label.replace(/\s+/g, ' ')
  )
    .slice(0, 100)
    .join('')
    .trim()
  if (!approvalId) {
    const existing = await ctx.db.one<{ id: string }>(sql`SELECT id FROM approvals
      WHERE workspace_id=${a.workspaceId} AND user_id=${a.user.id} AND project_id=${projectId}
      AND action=${action} AND label=${description} AND status='pending' AND expires_at>${now()}`)
    if (existing) fail(409, 'approval_required', { approvalId: existing.id })
  }
  await ctx.security.guard(a, {
    tier: 2,
    action,
    projectId,
    approvalId,
    label: description,
    payload: { id, kind, deviceId: a.deviceId }
  })
}
