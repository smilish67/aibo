import type { FastifyRequest } from 'fastify'
import { Id } from '@aibo/protocol'
import { z } from 'zod'
import type { Actor, Context } from '../contract.ts'

// A decision may be made on another device. Only the submitting login may
// consume it, for the precise resource kind and target that was reviewed.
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
  await ctx.security.guard(a, {
    tier: 2,
    action: 'work.delete',
    projectId,
    approvalId,
    label: label.slice(0, 190),
    payload: { id, kind, deviceId: a.deviceId }
  })
}
