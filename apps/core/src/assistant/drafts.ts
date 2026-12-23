import { createHmac, randomBytes } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { Id, Label } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context, type Security } from '../contract.ts'
import { access, audience, projectKeys, projectRoot } from '../desk/access.ts'
import { visibleCard } from '../desk/board.ts'
import { createDocument } from '../desk/documents.ts'
import { lockProject } from '../work/plane-trash.ts'
import { scrub } from './model.ts'

const path = projectRoot + '/drafts/:id'
const params = projectKeys.extend({ id: Id })
const version = z.strictObject({ revision: z.int().positive() })
const clean = (s: string) => !!s.trim() && !s.includes('\0') && scrub(s) === s
const content = {
  title: Label.refine(clean).refine((s) => !/[\u0000-\u001f]/u.test(s)),
  text: z.string().max(64000).refine(clean)
}
const edit = version.extend(content)
const confirmation = version.extend({
  confirm: z.literal('workspace'),
  expires: z.int(),
  token: z.hash('sha256')
})
const draft = z.looseObject({
  artifactType: z.literal('document'),
  draft: z.literal(true),
  title: z.string(),
  text: z.string(),
  sources: z
    .array(z.object({ id: Id, kind: z.literal('issue').optional(), projectId: Id.optional() }))
    .max(24)
    .optional(),
  shared: z.strictObject({ id: Id, revision: z.int().positive() }).optional()
})
type Target = { actor: Actor; projectId: string; id: string }

async function locked(tx: Query, { actor, projectId, id }: Target) {
  await lockProject(tx, actor, projectId)
  const scope = await tx.one<{ workspace: string; project: string }>(sql`
    SELECT w.name AS workspace,p.name AS project FROM workspace_members m
    JOIN workspaces w ON w.id=m.workspace_id JOIN projects p ON p.workspace_id=w.id
    JOIN auth_sessions s ON s.user_id=m.user_id
    WHERE m.workspace_id=${actor.workspaceId} AND p.id=${projectId} AND m.role='owner'
      AND m.user_id=${actor.user.id} AND s.device_id=${actor.deviceId} AND s.expires_at>${new Date().toISOString()}
      ${tx.dialect === 'pg' ? sql`FOR SHARE OF w,m,s` : sql.empty()}`)
  if (!scope) fail(403, 'forbidden')
  const row = await tx.one<{
    payload_json: string
    revision: number
  }>(sql`SELECT payload_json,revision FROM board_cards
    WHERE id=${id} AND project_id=${projectId} AND personal=1 AND created_by=${actor.user.id}
      AND card_type='artifact' AND removed_at IS NULL
      ${tx.dialect === 'pg' ? sql`FOR UPDATE` : sql.empty()}`)
  if (!row) fail(404, 'draft_not_found')
  const payload = JSON.parse(row.payload_json)
  const parsed = draft.safeParse(payload)
  if (!parsed.success) fail(404, 'draft_not_found')
  // Validate references without copying or re-reading any source text.
  for (const source of parsed.data.sources ?? []) {
    if (source.projectId && source.projectId !== projectId) fail(404, 'source_unavailable')
    const found =
      source.kind === 'issue'
        ? await tx.one(
            sql`SELECT id FROM active_issues WHERE id=${source.id} AND project_id=${projectId}`
          )
        : await tx.one(sql`SELECT b.id FROM board_cards b LEFT JOIN project_documents d ON d.card_id=b.id
        WHERE b.id=${source.id} AND b.project_id=${projectId} AND b.removed_at IS NULL AND d.archived_at IS NULL AND ${visibleCard(actor)}`)
    if (!found) fail(404, 'source_unavailable')
  }
  return { ...scope, revision: row.revision, payload: payload as z.infer<typeof draft> }
}

async function store(tx: Query, target: Target, revision: number, payload: unknown) {
  const saved = await tx.one<{
    revision: number
  }>(sql`UPDATE board_cards SET payload_json=${JSON.stringify(payload)},
    revision=revision+1,updated_at=${new Date().toISOString()} WHERE id=${target.id} AND project_id=${target.projectId}
    AND created_by=${target.actor.user.id} AND revision=${revision} AND personal=1 AND removed_at IS NULL RETURNING revision`)
  return saved ?? fail(409, 'stale_draft')
}

// These are interactive account routes only. A model tool cannot request or
// redeem a confirmation. Only the saved title and text reach createDocument.
export function installDrafts(ctx: Context) {
  const key = randomBytes(32)
  async function resolve(req: FastifyRequest, label?: string) {
    const { id } = params.parse(req.params)
    const { actor, projectId } = await access(
      ctx,
      req,
      label ? { action: 'document.edit', label } : undefined
    )
    if (actor.role !== 'owner') fail(403, 'forbidden')
    return { actor, projectId, id }
  }
  function sign(
    { actor, projectId, id }: Target,
    row: Awaited<ReturnType<typeof locked>>,
    revision: number,
    expires: number
  ) {
    return createHmac('sha256', key)
      .update(
        JSON.stringify([
          actor.workspaceId,
          actor.user.id,
          actor.deviceId,
          projectId,
          id,
          row.workspace,
          row.project,
          revision,
          row.payload.title,
          row.payload.text,
          expires
        ])
      )
      .digest('hex')
  }
  async function refresh({ actor, projectId, id }: Target) {
    await ctx.security.publish(audience(actor), { type: 'board:changed', projectId, blockId: id })
  }
  ctx.app.put(path, async (req) => {
    const data = edit.parse(req.body)
    const target = await resolve(req, tr('Save a personal draft'))
    const saved = await ctx.db.transaction(async (tx) => {
      const { revision, payload } = await locked(tx, target)
      if (revision !== data.revision) fail(409, 'stale_draft')
      if (payload.title === data.title && payload.text === data.text) return { revision }
      delete payload.shared
      return store(tx, target, revision, {
        ...payload,
        original: payload.original ?? { title: payload.title, text: payload.text },
        previousText: payload.text,
        title: data.title,
        text: data.text,
        summary: Array.from(data.text).slice(0, 360).join('')
      })
    })
    await refresh(target)
    return saved
  })
  ctx.app.post(path + '/scope', async (req) => {
    const { revision } = version.parse(req.body)
    const target = await resolve(req)
    return ctx.db.transaction(async (tx) => {
      const row = await locked(tx, target)
      if (row.revision !== revision || row.payload.shared) fail(409, 'stale_draft')
      edit.parse({ revision, title: row.payload.title, text: row.payload.text })
      const expires = Date.now() + 300000
      return {
        workspace: row.workspace,
        project: row.project,
        revision,
        expires,
        token: sign(target, row, revision, expires)
      }
    })
  })
  ctx.app.post(path + '/share', async (req) => {
    const { revision, expires, token } = confirmation.parse(req.body)
    const target = await resolve(req, tr('Create a shared document in the project'))
    const { actor, projectId } = target
    const events: Parameters<Security['publish']>[] = []
    const result = await ctx.db.transaction(async (tx) => {
      const row = await locked(tx, target)
      const { shared, title, text } = row.payload
      if ((shared?.revision ?? row.revision) !== revision) fail(409, 'stale_draft')
      if (expires <= Date.now() || token !== sign(target, row, revision, expires))
        fail(409, 'scope_changed')
      if (shared) {
        const existing =
          await tx.one(sql`SELECT d.card_id FROM project_documents d JOIN board_cards b ON b.id=d.card_id
          WHERE b.project_id=${projectId} AND b.id=${shared.id} AND b.created_by=${actor.user.id}
          AND b.personal=0 AND b.removed_at IS NULL AND d.archived_at IS NULL`)
        if (!existing) fail(409, 'document_unavailable')
        return { id: shared.id }
      }
      // Join the native creator to this transaction. Defer its board event
      // until both the document and private replay receipt have committed.
      const scoped: Context = {
        ...ctx,
        db: { ...ctx.db, ...tx, transaction: (job) => job(tx) },
        security: {
          ...ctx.security,
          publish: async (...args) => {
            events.push(args)
          }
        }
      }
      const doc = await createDocument(scoped, actor, projectId, { title, markdown: text })
      if (doc.title !== title) fail(409, 'stale_draft')
      await store(tx, target, revision, { ...row.payload, shared: { id: doc.id, revision } })
      return { id: doc.id }
    })
    for (const args of events) await ctx.security.publish(...args)
    if (events.length) await refresh(target)
    return result
  })
}
