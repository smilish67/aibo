import { randomUUID } from 'node:crypto'
import { Id, Label, Tier, type ServerEvent } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Audience, type Context, type GuardInput } from '../contract.ts'
import { digest, membership, now } from './identity.ts'
import { embedded } from '../desktop/host.ts'

export type Publish = (target: Audience & { deviceId?: string }, event: ServerEvent) => Promise<void>
export const injection = 'auth.2fa.inject'
const queue = '/api/workspaces/:workspaceId/approvals'

// Stable for JSON objects irrespective of insertion order. Reject values that
// JSON.stringify would silently drop or coerce to another action's argument.
function canonical(value: unknown, depth = 0): string {
  if (depth > 64) fail(400, 'invalid_payload')
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return JSON.stringify(value)
  if (Array.isArray(value))
    return '[' + Array.from(value, (v) => canonical(v, depth + 1)).join(',') + ']'
  if (typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    const obj = value as Record<string, unknown>
    return (
      '{' +
      Object.keys(obj)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical(obj[k], depth + 1))
        .join(',') +
      '}'
    )
  }
  fail(400, 'invalid_payload')
}

export async function enqueue(tx: Query, actor: Actor, input: GuardInput, expiresAt: string) {
  const id = randomUUID()
  const binding = JSON.stringify({ digest: digest(canonical(input.payload ?? {})) })
  await tx.rows(sql`INSERT INTO approvals(id,workspace_id,user_id,action,label,project_id,payload_json,expires_at)
    VALUES(${id},${actor.workspaceId},${actor.user.id},${input.action},${input.label},${input.projectId ?? null},${binding},${expiresAt})`)
  return id
}

export function approvals(ctx: Context, publish: Publish, onReject: (id: string) => Promise<void>) {
  const { app, db } = ctx
  async function guard(actor: Actor, input: GuardInput) {
    const { workspaceId, user } = actor
    const { action, tier, projectId, approvalId, label } = input
    Tier.parse(tier)
    if (action === injection) fail(403, 'reserved_action')
    await membership(db, actor, workspaceId, tier !== 0, projectId)
    if (tier === 0) return
    Label.parse(label)
    const target = { workspaceId, userId: user.id }
    if (tier === 1) {
      // On the person's own PC everything routine is seen where it happens.
      if (embedded()) return
      // Only hint at known UI surfaces. Never expose an arbitrary guard
      // action, which can contain deployment-specific identifiers.
      const notice = { type: 'auth:notice', label } as const
      if (action === 'work.trash' || action === 'work.restore')
        return publish(target, { ...notice, feedbackSurface: 'issues' })
      if (action === 'document.edit') return publish(target, { ...notice, feedbackSurface: 'document' })
      return publish(target, notice)
    }
    z.string().min(1).max(200).parse(action)
    if (approvalId === undefined) {
      const id = await enqueue(db, actor, input, new Date(Date.now() + 15 * 60_000).toISOString())
      await publish(target, { type: 'auth:approval_required', approvalId: id, label, projectId })
      fail(409, 'approval_required', { approvalId: id })
    }
    Id.parse(approvalId)
    const binding = JSON.stringify({ digest: digest(canonical(input.payload ?? {})) })
    const scope = sql`id=${approvalId} AND workspace_id=${workspaceId} AND user_id=${user.id} AND
      ${projectId === undefined ? sql`project_id IS NULL` : sql`project_id=${projectId}`} AND action=${action}
      AND label=${label} AND payload_json=${binding} AND expires_at>${now()}`
    if (
      !(await db.one(
        sql`UPDATE approvals SET status='consumed' WHERE ${scope} AND status='approved' RETURNING id`
      ))
    ) {
      if (await db.one(sql`SELECT id FROM approvals WHERE ${scope} AND status='pending'`))
        fail(409, 'approval_required', { approvalId })
      fail(403, 'invalid_approval')
    }
  }
  app.get(queue, async (req) => {
    const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
    const { user, deviceId } = await ctx.security.actor(req, workspaceId, true)
    return db.rows(sql`SELECT a.id,a.id AS "approvalId",a.project_id AS "projectId",a.action,a.label,a.status,
      a.created_at AS "createdAt",a.expires_at AS "expiresAt" FROM approvals a
      LEFT JOIN auth_challenges c ON c.approval_id=a.id
      WHERE a.workspace_id=${workspaceId} AND a.user_id=${user.id} AND a.status='pending' AND a.expires_at>${now()}
        AND (a.action<>${injection} OR c.device_id=${deviceId}) ORDER BY a.created_at,a.id`)
  })
  app.post(queue + '/:id', async (req) => {
    const { workspaceId, id } = z.object({ workspaceId: Id, id: Id }).parse(req.params)
    const { user, deviceId } = await ctx.security.actor(req, workspaceId, true)
    const { decision } = z.strictObject({ decision: z.enum(['approve', 'reject']) }).parse(req.body)
    const status = decision === 'approve' ? 'approved' : 'rejected'
    const row = await db.one<{
      action: string
    }>(sql`UPDATE approvals SET status=${status},resolved_at=${now()}
      WHERE id=${id} AND workspace_id=${workspaceId} AND user_id=${user.id} AND status='pending' AND expires_at>${now()}
        AND (action<>${injection} OR EXISTS(SELECT 1 FROM auth_challenges c WHERE c.approval_id=${id}
           AND c.device_id=${deviceId} AND c.consumed_at IS NULL AND c.expires_at>${now()}))
      RETURNING action`)
    if (!row) fail(409, 'approval_unavailable')
    const challenge = row.action === injection
    if (challenge && status === 'rejected') await onReject(id)
    else
      await publish(
        { workspaceId, userId: user.id, deviceId: challenge ? deviceId : undefined },
        { type: 'auth:resolved', id }
      )
    return { id, status }
  })
  return guard
}
