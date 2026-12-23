import { randomUUID } from 'node:crypto'
import { Id, Project, type Workspace } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Context, type Actor } from '../contract.ts'
import { newWorkspace, workspaceInput } from './identity.ts'
import { firstArea, prepareFirst } from '../desk/areas.ts'

const projectInput = Project.pick({ name: true, keyPrefix: true, description: true }).strict()
// An explicit prefix is honored. Automatic prefixes are allocated atomically
// in the workspace, including for non-Latin names and concurrent creation.
function prefixFor(name: string) {
  const tokens =
    name
      .normalize('NFKD')
      .toUpperCase()
      .match(/[A-Z][A-Z0-9]*/g) ?? []
  return (tokens.length > 1 ? tokens.map((v) => v[0]).join('') : (tokens[0] ?? 'P')).slice(0, 6)
}
const key = z.object({ workspaceId: Id })
const projectKey = key.extend({ projectId: Id })
const workspaceFields = sql`SELECT w.id,w.name,w.slug,m.role FROM workspaces w JOIN workspace_members m ON w.id=m.workspace_id`
const projectFields = sql`id, workspace_id AS "workspaceId", name, key_prefix AS "keyPrefix", description, archived_at AS "archivedAt"`
const path = '/api/workspaces/:workspaceId'
const projects = path + '/projects'
const detail = projects + '/:projectId'

function owner(actor: Actor) {
  if (actor.role !== 'owner') fail(403, 'owner_required')
}
async function update<T>(job: Promise<T | undefined>, conflict: string) {
  try {
    return (await job) ?? fail(404, 'not_found')
  } catch (e) {
    const err = e as { cause?: { code?: string }; code?: string; errcode?: number }
    if (err.errcode === 2067 || err.cause?.code === '23505' || err.code === '23505') fail(409, conflict)
    throw e
  }
}

export async function addProject(
  tx: Query,
  dataRoot: string,
  actor: Actor,
  input: unknown,
  id: string = randomUUID()
) {
  const { name, keyPrefix, description, area } = projectInput
    .extend({
      keyPrefix: Project.shape.keyPrefix.optional(),
      area: firstArea.optional()
    })
    .parse(input)
  const base = keyPrefix ?? prefixFor(name)
  for (let attempt = 0; attempt < 32; attempt++) {
    const prefix =
      attempt === 0
        ? base
        : attempt < 10
          ? base + (attempt + 1)
          : base.slice(0, 4) + randomUUID().slice(0, 6).toUpperCase()
    const row =
      await tx.one<Project>(sql`INSERT INTO projects(id,workspace_id,name,key_prefix,description)
        VALUES(${id},${actor.workspaceId},${name},${prefix},${description})
        ON CONFLICT DO NOTHING RETURNING ${projectFields}`)
    if (row) {
      await prepareFirst(tx, dataRoot, actor, row.id, area)
      return row
    }
    if (keyPrefix) break
  }
  return fail(409, 'key_taken')
}
export async function createProject(
  { db, security, dataRoot }: Pick<Context, 'db' | 'security' | 'dataRoot'>,
  actor: Actor,
  input: unknown,
  id?: string
) {
  const created = await db.transaction((tx) => addProject(tx, dataRoot, actor, input, id))
  await security.publish(
    { workspaceId: actor.workspaceId },
    { type: 'project:changed', projectId: created.id }
  )
  return created
}

export function workspaces(
  { app, db, security, dataRoot }: Context,
  disconnect: (workspaceId: string, userId?: string) => void
) {
  app.get('/api/workspaces', async (req) => {
    const { user } = await security.principal(req)
    return db.rows<Workspace>(
      sql`${workspaceFields} WHERE m.user_id=${user.id} ORDER BY w.created_at,w.id`
    )
  })
  app.post('/api/workspaces', async (req) => {
    const { user } = await security.principal(req)
    const { name, slug } = workspaceInput.parse(req.body)
    return db.transaction((tx) => newWorkspace(tx, user.id, name, slug))
  })
  app.get(path, async (req) => {
    const { workspaceId } = key.parse(req.params)
    const { user } = await security.actor(req, workspaceId)
    return (
      (await db.one<Workspace>(
        sql`${workspaceFields} WHERE w.id=${workspaceId} AND m.user_id=${user.id}`
      )) ?? fail(404, 'not_found')
    )
  })
  app.patch(path, async (req) => {
    const { workspaceId } = key.parse(req.params)
    owner(await security.actor(req, workspaceId, true))
    const { name, slug } = workspaceInput.partial().parse(req.body)
    if (!name && !slug) fail(400, 'invalid_input')
    return update(
      db.one(sql`UPDATE workspaces SET name=coalesce(${name ?? null},name),slug=coalesce(${slug ?? null},slug)
      WHERE id=${workspaceId} RETURNING id,name,slug,'owner' AS role`),
      'slug_taken'
    )
  })
  app.post(path + '/invites', async (req) => {
    const { workspaceId } = key.parse(req.params)
    owner(await security.actor(req, workspaceId, true))
    const { userId, role } = z
      .strictObject({ userId: Id, role: z.enum(['member', 'guest']).default('member') })
      .parse(req.body)
    if (!(await db.one(sql`SELECT id FROM users WHERE id=${userId}`))) fail(404, 'user_not_found')
    return (
      (await db.one(sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES (${workspaceId},${userId},${role})
      ON CONFLICT DO NOTHING RETURNING user_id AS "userId",role`)) ?? fail(409, 'already_member')
    )
  })
  app.delete(path + '/members/:userId', async (req) => {
    const { workspaceId, userId } = key.extend({ userId: Id }).parse(req.params)
    owner(await security.actor(req, workspaceId, true))
    await db.transaction(async (tx) => {
      if (
        !(await tx.one(
          sql`DELETE FROM workspace_members WHERE workspace_id=${workspaceId} AND user_id=${userId} AND role<>'owner' RETURNING user_id`
        ))
      )
        fail(404, 'member_not_found')
      await tx.rows(
        sql`DELETE FROM channel_members WHERE user_id=${userId} AND channel_id IN (SELECT id FROM channels WHERE workspace_id=${workspaceId})`
      )
      await tx.rows(
        sql`UPDATE approvals SET status='expired' WHERE workspace_id=${workspaceId} AND user_id=${userId} AND status IN ('pending','approved')`
      )
    })
    disconnect(workspaceId, userId)
    return { ok: true }
  })
  app.get(projects, async (req) => {
    const { workspaceId } = key.parse(req.params)
    await security.actor(req, workspaceId)
    return db.rows<Project>(
      sql`SELECT ${projectFields} FROM projects WHERE workspace_id=${workspaceId} ORDER BY name,id`
    )
  })
  app.post(projects, async (req) => {
    const { workspaceId } = key.parse(req.params)
    const actor = await security.actor(req, workspaceId, true)
    return createProject({ db, security, dataRoot }, actor, req.body)
  })
  app.get(detail, async (req) => {
    const { workspaceId, projectId } = projectKey.parse(req.params)
    await security.actor(req, workspaceId)
    return (
      (await db.one<Project>(
        sql`SELECT ${projectFields} FROM projects WHERE workspace_id=${workspaceId} AND id=${projectId}`
      )) ?? fail(404, 'project_not_found')
    )
  })
  app.patch(detail, async (req) => {
    const { workspaceId, projectId } = projectKey.parse(req.params)
    await security.actor(req, workspaceId, true, projectId)
    const { name, keyPrefix, description } = projectInput
      .extend({ description: Project.shape.description.removeDefault() })
      .partial()
      .parse(req.body)
    if (!name && !keyPrefix && description === undefined) fail(400, 'invalid_input')
    // The same row serializes prefix changes and the issue sequence allocator.
    // Keep links and subscriptions stable. Only the displayed keys change.
    const updated = await update(
      db.transaction(async (tx) => {
        const row = await tx.one<Project>(sql`UPDATE projects SET name=coalesce(${name ?? null},name),
        key_prefix=coalesce(${keyPrefix ?? null},key_prefix),description=coalesce(${description ?? null},description)
        WHERE workspace_id=${workspaceId} AND id=${projectId} RETURNING ${projectFields}`)
        if (row && keyPrefix) {
          await tx.rows(sql`UPDATE issues SET issue_key=${keyPrefix + '-'} || CAST(sequence_id AS TEXT)
            WHERE project_id=${projectId} AND issue_key<>${keyPrefix + '-'} || CAST(sequence_id AS TEXT)`)
        }
        return row
      }),
      'key_taken'
    )
    await security.publish({ workspaceId }, { type: 'project:changed', projectId })
    return updated
  })
  for (const route of [path, detail]) {
    app.delete(route, async (req) => {
      const { workspaceId, projectId } = key.extend({ projectId: Id.optional() }).parse(req.params)
      const actor = await security.actor(req, workspaceId, true, projectId)
      owner(actor)
      const { approvalId } = z.strictObject({ approvalId: Id.optional() }).parse(req.body ?? {})
      await security.guard(actor, {
        tier: 2,
        action: projectId ? 'project.delete' : 'workspace.delete',
        projectId,
        approvalId,
        label: projectId ? tr('Delete a project for good') : tr('Delete a workspace for good')
      })
      try {
        const deleted = await db.one(
          projectId
            ? sql`DELETE FROM projects WHERE workspace_id=${workspaceId} AND id=${projectId} RETURNING id`
            : sql`DELETE FROM workspaces WHERE id=${workspaceId} RETURNING id`
        )
        if (!deleted) fail(404, 'not_found')
      } catch (err) {
        // Append-only notes can prevent a cascading deletion.
        if ((err as { statusCode?: number }).statusCode) throw err
        fail(409, 'delete_blocked')
      }
      if (!projectId) disconnect(workspaceId)
      return { ok: true }
    })
  }
}
