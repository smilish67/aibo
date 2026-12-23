import { randomUUID } from 'node:crypto'
import { readPreference, replacePreference, preferencePath } from './preferences.ts'
import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { projectRoot } from '../desk/access.ts'
import { digest, membership } from '../security/identity.ts'
import type { Answer } from './grounding.ts'

const styleValue = z.enum(['concise', 'detailed', 'default'])
export type Style = z.infer<typeof styleValue>
const state = z.strictObject({
  scope: z.hash('sha256'),
  request: z.hash('sha256').optional(),
  revision: z.uuid(),
  current: styleValue,
  pending: styleValue.optional(),
  previous: styleValue.optional()
})
type State = z.infer<typeof state>
const choice = z.strictObject({
  revision: z.uuid(),
  decision: z.enum(['accept', 'decline', 'undo', 'reset'])
})

// Preferences follow the account across devices and project areas. An empty
// project is a separate workspace conversation, never a fallback for a project.
async function storage(ctx: Context, a: Actor, p: string, update?: (s: State) => State) {
  if (a.role === 'guest') fail(403, 'forbidden')
  const scope = digest(JSON.stringify([a.workspaceId, a.user.id, p]))
  // Serialize read/check/rename across Core instances sharing the database.
  // SQLite takes BEGIN IMMEDIATE. On Postgres lock just this membership.
  return ctx.db.transaction(async (tx) => {
    if (tx.dialect === 'pg')
      await tx.one(
        sql`SELECT 1 FROM workspace_members WHERE workspace_id=${a.workspaceId} AND user_id=${a.user.id} FOR UPDATE`
      )
    await membership(tx, a, a.workspaceId, true, p || undefined)
    if (
      p &&
      !(await tx.one(
        sql`SELECT 1 FROM projects WHERE id=${p} AND workspace_id=${a.workspaceId} AND archived_at IS NULL`
      ))
    )
      fail(404, 'project_not_found')
    const path = await preferencePath(ctx, 'reply-styles', scope)
    const before: State = (await readPreference(path, scope, state)) ?? {
      scope,
      current: 'default',
      revision: randomUUID()
    }
    if (!update) return before
    const after = update(before)
    if (after === before) return before
    after.revision = randomUUID()
    await replacePreference(path, after)
    return after
  })
}

const instructions = {
  default: '',
  concise: 'The user confirmed that answers should give just the main points.',
  detailed: 'The user confirmed that answers should explain the evidence and the steps in detail.'
}

export async function styleInstruction(ctx: Context, a: Actor, p: string): Promise<string> {
  return instructions[(await storage(ctx, a, p)).current]
}

export async function proposeStyle(
  ctx: Context,
  a: Actor,
  p: string,
  requestId: string,
  style: Style
): Promise<Answer> {
  styleValue.parse(style)
  const request = digest(Id.parse(requestId))
  if (a.role === 'guest') fail(403, 'forbidden')
  await ctx.security.guard(a, {
    tier: 1,
    action: 'assistant.style.propose',
    projectId: p || undefined,
    label: tr('Suggest a way of answering')
  })
  const result = await storage(ctx, a, p, (s) =>
    s.request === request || s.current === style ? s : { ...s, request, pending: style }
  )
  if (result.current === style) return { text: tr('I already answer that way.') }
  if (result.pending !== style)
    return { text: tr('That suggestion was already handled. The way of answering stays as it is.') }
  const how = { concise: tr('briefly'), detailed: tr('in detail'), default: tr('the usual way') }
  return {
    text: tr('Shall I answer {how} from now on {note}? It applies from the next answer once saved.', {
      note: p ? tr('in this project') : tr('in talks without a project'),
      how: how[style]
    })
  }
}

function decide(s: State, input: z.infer<typeof choice>): State {
  if (input.revision !== s.revision) fail(409, 'stale_style')
  if (s.pending) {
    if (input.decision === 'accept')
      return { ...s, current: s.pending, previous: s.current, pending: undefined }
    if (input.decision === 'decline') return { ...s, pending: undefined }
  } else {
    if (input.decision === 'undo' && s.previous)
      return { ...s, current: s.previous, previous: undefined }
    if (input.decision === 'reset' && s.current !== 'default')
      return { ...s, current: 'default', previous: s.current }
  }
  fail(409, 'stale_style')
}

export function installStyle(ctx: Context): void {
  for (const root of ['/api/workspaces/:workspaceId', projectRoot]) {
    ctx.app.route({
      method: ['GET', 'POST'],
      url: root + '/reply-style',
      async handler(req, res) {
        res.header('Cache-Control', 'no-store')
        const { workspaceId, projectId } = z
          .object({ workspaceId: Id, projectId: Id.optional() })
          .parse(req.params)
        const a = await ctx.security.actor(req, workspaceId, true, projectId)
        if (a.role === 'guest') fail(403, 'forbidden')
        if (req.headers['x-aibo-device'] !== a.deviceId) fail(401, 'unauthenticated')
        z.strictObject({}).parse(req.query)
        const input = req.method === 'POST' ? choice.parse(req.body) : undefined
        if (input)
          await ctx.security.guard(a, {
            tier: 1,
            action: 'assistant.style.' + input.decision,
            projectId,
            label: tr('Choose the way of answering')
          })
        const { current, pending, previous, revision } = await storage(
          ctx,
          a,
          projectId ?? '',
          input && ((s) => decide(s, input))
        )
        return { current, pending, previous, revision }
      }
    })
  }
}
