import { randomUUID } from 'node:crypto'
import { Id, Priority, StateGroup, Issue } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, type Context, fail } from '../contract.ts'
import {
  actor,
  base,
  bodyText,
  checkMembers,
  existing,
  list,
  now,
  params,
  project,
  visible
} from './common.ts'
import { forgetMemberships, installTrash, lockIssueProject, trashIssue } from './plane-trash.ts'
import { states } from './catalog.ts'

import {
  attributes,
  details,
  hydrate,
  hydrateVisible,
  saveDetails,
  recordChanges,
  type RecordRow
} from './plane-details.ts'
import { planeProjects } from './plane-projects.ts'
export const input = z.strictObject({
  ...attributes,
  title: Issue.shape.title,
  descriptionMd: z.string().max(100000).optional(),
  stateId: Id.optional(),
  priority: Priority.optional(),
  assigneeId: Id.nullish(),
  cycleId: Id.nullish(),
  moduleId: Id.nullish(),
  dueDate: z.iso.date().nullish(),
  labelIds: z.array(Id).max(64).optional()
})
const filter = z
  .object({
    projectId: Id,
    stateId: Id,
    stateGroup: StateGroup,
    priority: Priority,
    assigneeId: Id,
    reporterId: Id,
    cycleId: Id,
    moduleId: Id,
    labelId: Id
  })
  .partial()
const fields = sql`i.id,i.project_id AS "projectId",i.sequence_id AS "sequenceId",i.issue_key AS "issueKey",i.title,i.description_md AS "descriptionMd",i.state_id AS "stateId",i.priority,i.assignee_id AS "assigneeId",i.reporter_id AS "reporterId",i.cycle_id AS "cycleId",i.module_id AS "moduleId",i.due_date AS "dueDate",i.created_at AS "createdAt",i.updated_at AS "updatedAt"`
const source = (a: Actor) =>
  sql`FROM active_issues i LEFT JOIN issue_details d ON d.issue_id=i.id JOIN projects p ON p.id=i.project_id WHERE p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL`
export async function issue(db: Query, a: Actor, id: string, write = false) {
  const row = await existing<RecordRow>(
    db,
    sql`SELECT ${fields},${details(a)} ${source(a)} AND i.id=${id}${write && db.dialect === 'pg' ? sql` FOR UPDATE OF i` : sql.empty()}`
  )
  return (await hydrate(db, [row], write))[0]
}
async function validate(tx: Query, a: Actor, p: string, data: Partial<z.infer<typeof input>>) {
  if (data.assigneeIds && data.assigneeId !== undefined) fail(400, 'ambiguous_assignee')
  await checkMembers(tx, a, data.assigneeIds ?? (data.assigneeId ? [data.assigneeId] : []))
  for (const [table, id] of [
    ['cycles', data.cycleId],
    ['modules', data.moduleId],
    ['issue_states', data.stateId]
  ] as const) {
    if (
      id &&
      !(await tx.one(sql`SELECT 1 FROM ${sql.identifier(table)} WHERE project_id=${p} AND id=${id}`))
    )
      fail(400, 'invalid_reference')
  }
  if (
    data.labelIds?.length &&
    (await tx.rows(sql`SELECT 1 FROM labels WHERE project_id=${p} AND id IN (${list(data.labelIds)})`))
      .length !== data.labelIds.length
  )
    fail(400, 'invalid_labels')
}
async function setLabels(tx: Query, p: string, id: string, labels: string[]) {
  await tx.rows(sql`DELETE FROM issue_labels WHERE issue_id=${id}`)
  if (labels.length)
    await tx.rows(
      sql`INSERT INTO issue_labels(project_id,issue_id,label_id) VALUES ${sql.join(
        labels.map((l) => sql`(${p},${id},${l})`),
        sql`,`
      )}`
    )
}
export async function createIssue(
  tx: Query,
  a: Actor,
  p: string,
  data: z.infer<typeof input>,
  id: string = randomUUID()
) {
  const { prefix, n } = await existing<{ prefix: string; n: number }>(
    tx,
    sql`UPDATE projects SET next_issue_number=next_issue_number+1 WHERE workspace_id=${a.workspaceId} AND id=${p} AND archived_at IS NULL RETURNING key_prefix AS prefix,next_issue_number-1 AS n`
  )
  const groups = await states(tx, p)
  const stateId =
    data.stateId ?? groups.find((s) => s.stateGroup === 'backlog')?.id ?? fail(409, 'missing_backlog')
  await validate(tx, a, p, data)
  await tx.rows(sql`INSERT INTO issues(id,project_id,sequence_id,issue_key,title,description_md,state_id,priority,assignee_id,reporter_id,cycle_id,module_id,due_date)
 VALUES(${id},${p},${n},${prefix + '-' + n},${data.title},${data.descriptionMd ?? ''},${stateId},${data.priority ?? 'none'},${data.assigneeIds?.[0] ?? data.assigneeId ?? null},${a.user.id},${data.cycleId ?? null},${data.moduleId ?? null},${data.dueDate ?? null})`)
  if (data.labelIds) await setLabels(tx, p, id, data.labelIds)
  await saveDetails(tx, a, p, id, data)
  const saved = await issue(tx, a, id)
  await recordChanges(tx, a, saved)
  return saved
}
export async function changed<T extends Issue>(ctx: Context, a: Actor, row: T) {
  await ctx.security.publish(
    { workspaceId: a.workspaceId },
    { type: 'issue:changed', projectId: row.projectId, issueId: row.id }
  )
  return row
}
// A server-side caller can require its pre-guard snapshot to still match.
// The public PATCH payload and its field-specific expectations stay unchanged.
const snapshotFields = [
  'projectId',
  'issueKey',
  'updatedAt',
  'stateId',
  'startDate',
  'dueDate',
  'priority'
] as const
export async function editIssue(
  ctx: Context,
  a: Actor,
  id: string,
  body: unknown,
  snapshot?: Pick<RecordRow, (typeof snapshotFields)[number]>
) {
  const { expected, attachmentChange, ...patch } = input
    .partial()
    .extend({
      attachmentChange: z.strictObject({ id: Id, action: z.enum(['add', 'remove']) }).optional(),
      archived: z.boolean().optional(),
      expected: z
        .strictObject({
          deviceId: Id,
          title: z.string().max(255).optional(),
          descriptionMd: z.string().max(100000).optional()
        })
        .optional()
    })
    .parse(body)
  if (expected && expected.deviceId !== a.deviceId) fail(403, 'login_changed')
  const row = await ctx.db.transaction(async (tx) => {
    await lockIssueProject(tx, a, id)
    const prev = await issue(tx, a, id, true)
    if (snapshot && snapshotFields.some((field) => snapshot[field] !== prev[field]))
      fail(409, 'edit_conflict')
    // A file upload can outlive another editor's changes. Merge the one
    // link under the issue lock, keeping the existing file checks below.
    if (attachmentChange) {
      if (patch.attachmentIds) fail(400, 'ambiguous_attachments')
      const ids = new Set(prev.attachments.map((file) => file.id))
      if (attachmentChange.action === 'add') ids.add(attachmentChange.id)
      else ids.delete(attachmentChange.id)
      patch.attachmentIds = attributes.attachmentIds.parse([...ids])
    }
    // Compare the edited fields under the same lock as the update. A
    // parallel priority or label edit need not invalidate a title change.
    if (expected)
      for (const field of ['title', 'descriptionMd'] as const) {
        if (expected[field] !== undefined && expected[field] !== prev[field]) fail(409, 'edit_conflict')
      }
    if (prev.archivedAt && (patch.archived !== false || Object.keys(patch).length !== 1))
      fail(409, 'issue_archived')
    const i = { ...prev, ...patch }
    if (patch.assigneeIds) i.assigneeId = patch.assigneeIds[0] ?? null
    await validate(tx, a, i.projectId, patch)
    await tx.rows(
      sql`UPDATE issues SET title=${i.title},description_md=${i.descriptionMd},state_id=${i.stateId},priority=${i.priority},assignee_id=${i.assigneeId},cycle_id=${i.cycleId},module_id=${i.moduleId},due_date=${i.dueDate},updated_at=${now()} WHERE id=${i.id}`
    )
    await forgetMemberships(tx, i.projectId, i.id, patch)
    if (patch.labelIds) await setLabels(tx, i.projectId, i.id, patch.labelIds)
    await saveDetails(tx, a, i.projectId, i.id, patch, prev)
    const saved = await issue(tx, a, i.id)
    await recordChanges(tx, a, saved, await hydrateVisible(tx, prev))
    return saved
  })
  return changed(ctx, a, row)
}
const commentFields = sql`id,issue_id AS "issueId",author_id AS "authorId",author_type AS "authorType",body_md AS "bodyMd",created_at AS "createdAt"`
export function issues(ctx: Context) {
  const { app, db } = ctx
  planeProjects(ctx)
  installTrash(ctx)
  for (const path of [base, project])
    app.get(path + '/issues', async (req) => {
      const f = filter.parse(req.query)
      const a = await actor(ctx, req, f.projectId)
      const filters = {
        project_id: params(req).projectId ?? f.projectId,
        state_id: f.stateId,
        priority: f.priority,
        reporter_id: f.reporterId,
        cycle_id: f.cycleId,
        module_id: f.moduleId
      }
      const where = sql.empty()
      for (const [key, v] of Object.entries(filters))
        if (v) where.append(sql` AND i.${sql.identifier(key)}=${v}`)
      if (f.assigneeId)
        where.append(
          sql` AND (i.assignee_id=${f.assigneeId} OR EXISTS (SELECT 1 FROM issue_assignees a WHERE a.issue_id=i.id AND a.user_id=${f.assigneeId}))`
        )
      if (f.stateGroup)
        where.append(
          sql` AND i.state_id IN (SELECT id FROM issue_states WHERE state_group=${f.stateGroup})`
        )
      if (f.labelId)
        where.append(
          sql` AND EXISTS(SELECT 1 FROM issue_labels l WHERE l.issue_id=i.id AND l.label_id=${f.labelId})`
        )
      return hydrate(
        db,
        await db.rows<RecordRow>(
          sql`SELECT ${fields},${details(a)} ${source(a)} ${where} ORDER BY i.updated_at DESC,i.sequence_id DESC,i.id`
        )
      )
    })
  app.post(project + '/issues', async (req) => {
    const a = await actor(ctx, req)
    const row = await db.transaction((tx) =>
      createIssue(tx, a, params(req).projectId, input.parse(req.body))
    )
    return changed(ctx, a, row)
  })
  const path = base + '/issues/:issueId'
  app.get(path, async (req) => issue(db, await actor(ctx, req), params(req).issueId))
  app.get(path + '/source', async (req) => {
    const a = await actor(ctx, req)
    const { issueId } = params(req)
    // A project member may see an issue without being allowed to know which
    // conversation created it. Never put private channel data on the issue.
    const row = await existing<{
      messageId: string | null
      name: string
      kind: string
      channelId: string
    }>(
      db,
      sql`SELECT origin."messageId", origin.name, origin.kind, origin."channelId"
        FROM active_issues i JOIN projects p ON p.id=i.project_id
        LEFT JOIN (
          SELECT m.linked_issue_id,m.id AS "messageId",c.id AS "channelId",c.name,c.kind,c.project_id
          FROM messages m JOIN channels c ON c.id=m.channel_id
          WHERE m.linked_issue_id=${issueId} AND m.deleted_at IS NULL AND ${visible(a)}
        ) origin ON origin.linked_issue_id=i.id AND (origin.project_id IS NULL OR origin.project_id=i.project_id)
        WHERE i.id=${issueId} AND p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL
        ORDER BY origin."messageId" LIMIT 1`
    )
    return { source: row.messageId ? row : null }
  })
  app.patch(path, async (req) => editIssue(ctx, await actor(ctx, req), params(req).issueId, req.body))
  app.delete(path, async (req) => {
    const a = await actor(ctx, req)
    z.strictObject({}).parse(req.query)
    const { issueId } = params(req)
    const row = await existing<{ projectId: string }>(
      db,
      sql`SELECT i.project_id AS "projectId" FROM active_issues i JOIN projects p ON p.id=i.project_id WHERE p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL AND i.id=${issueId}`
    )
    return trashIssue(ctx, a, row.projectId, issueId)
  })
  app.get(path + '/activity', async (req) => {
    const row = await issue(db, await actor(ctx, req), params(req).issueId)
    const history = await db.rows<{ id: string; actorId: string; changes: string; createdAt: string }>(
      sql`SELECT id,actor_id AS "actorId",changes_json AS changes,created_at AS "createdAt" FROM issue_activity WHERE issue_id=${row.id} ORDER BY created_at,id`
    )
    const hidden = new Set(
      (
        await db.rows<{ id: string }>(
          sql`SELECT target_id AS id FROM work_trash WHERE project_id=${row.projectId} AND kind='issues'`
        )
      ).map((item) => item.id)
    )
    return history.map((h) => {
      const changes = JSON.parse(h.changes)
      for (const key of ['parentId', 'relatedIds']) {
        if (Array.isArray(changes[key]) && changes[key].flat().some((id: string) => hidden.has(id)))
          changes[key] = true
      }
      return { ...h, changes }
    })
  })
  app.put(path + '/subscription', async (req) => {
    const a = await actor(ctx, req)
    const { subscribed } = z.strictObject({ subscribed: z.boolean() }).parse(req.body)
    return db.transaction(async (tx) => {
      await lockIssueProject(tx, a, params(req).issueId)
      const row = await issue(tx, a, params(req).issueId, true)
      if (subscribed)
        await tx.rows(
          sql`INSERT INTO issue_subscriptions(issue_id,user_id) VALUES (${row.id},${a.user.id}) ON CONFLICT DO NOTHING`
        )
      else
        await tx.rows(
          sql`DELETE FROM issue_subscriptions WHERE issue_id=${row.id} AND user_id=${a.user.id}`
        )
      return { subscribed }
    })
  })
  app.get(path + '/comments', async (req) => {
    const row = await issue(db, await actor(ctx, req), params(req).issueId)
    return db.rows(
      sql`SELECT ${commentFields} FROM issue_comments WHERE issue_id=${row.id} ORDER BY created_at,id`
    )
  })
  app.post(path + '/comments', async (req) => {
    const a = await actor(ctx, req)
    const { bodyMd, clientCommentId } = z
      .strictObject({ bodyMd: bodyText, clientCommentId: z.uuid().optional() })
      .parse(req.body)
    return addComment(ctx, a, params(req).issueId, bodyMd, 'user', clientCommentId)
  })
}
type Comment = {
  id: string
  issueId: string
  authorId: string
  authorType: 'user' | 'aibo'
  bodyMd: string
  createdAt: string
}
export async function addComment(
  ctx: Context,
  a: Actor,
  issueId: string,
  bodyMd: string,
  author: 'user' | 'aibo',
  id: string = randomUUID()
) {
  const { row, comment } = await ctx.db.transaction(async (tx) => {
    await lockIssueProject(tx, a, issueId)
    const row = await issue(tx, a, issueId, true)
    if (row.archivedAt) fail(409, 'issue_archived')
    const comment = await tx.one<Comment>(
      sql`INSERT INTO issue_comments(id,issue_id,author_id,author_type,body_md) VALUES(${id},${row.id},${a.user.id},${author},${bodyMd}) ON CONFLICT(id) DO NOTHING RETURNING ${commentFields}`
    )
    if (comment) return { row, comment }
    // A lost response must not duplicate the post or replay a different
    // user's content. The issue and membership checks still run on retry.
    const previous = await tx.one<Comment>(
      sql`SELECT ${commentFields} FROM issue_comments WHERE id=${id} AND issue_id=${row.id} AND author_id=${a.user.id} AND author_type=${author} AND body_md=${bodyMd}`
    )
    return { row, comment: previous ?? fail(409, 'comment_conflict') }
  })
  await changed(ctx, a, row)
  return comment
}
