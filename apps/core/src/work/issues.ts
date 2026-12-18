import { randomUUID } from 'node:crypto'
import { Id, Label, Priority, StateGroup, type Issue } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, type Context, fail } from '../contract.ts'
import {
  actor,
  base,
  bodyText,
  checkMembers,
  destructive,
  existing,
  list,
  now,
  params,
  project
} from './common.ts'
import { states } from './catalog.ts'

const input = z.strictObject({
  title: Label,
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
  sql`FROM issues i JOIN projects p ON p.id=i.project_id WHERE p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL`
async function withLabels(db: Query, rows: Issue[]) {
  if (!rows.length) return []
  const map = new Map<string, string[]>()
  for (let start = 0; start < rows.length; start += 500) {
    const ids = rows.slice(start, start + 500).map((i) => i.id)
    for (const row of await db.rows<{ issue_id: string; label_id: string }>(
      sql`SELECT issue_id,label_id FROM issue_labels WHERE issue_id IN (${list(ids)}) ORDER BY label_id`
    )) {
      const labels = map.get(row.issue_id) ?? []
      labels.push(row.label_id)
      map.set(row.issue_id, labels)
    }
  }
  return rows.map((row) => ({ ...row, labelIds: map.get(row.id) ?? [] }))
}
export async function issue(db: Query, a: Actor, id: string, write = false) {
  const row = await existing<Issue>(
    db,
    sql`SELECT ${fields} ${source(a)} AND i.id=${id}${write && db.dialect === 'pg' ? sql` FOR UPDATE OF i` : sql.empty()}`
  )
  return (await withLabels(db, [row]))[0]
}
async function validate(tx: Query, a: Actor, p: string, data: Partial<z.infer<typeof input>>) {
  if (data.assigneeId) await checkMembers(tx, a, [data.assigneeId])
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
 VALUES(${id},${p},${n},${prefix + '-' + n},${data.title},${data.descriptionMd ?? ''},${stateId},${data.priority ?? 'none'},${data.assigneeId ?? null},${a.user.id},${data.cycleId ?? null},${data.moduleId ?? null},${data.dueDate ?? null})`)
  if (data.labelIds) await setLabels(tx, p, id, data.labelIds)
  return issue(tx, a, id)
}
export async function changed(ctx: Context, a: Actor, row: Issue) {
  await ctx.security.publish(
    { workspaceId: a.workspaceId },
    { type: 'issue:changed', projectId: row.projectId, issueId: row.id }
  )
  return row
}
const commentFields = sql`id,issue_id AS "issueId",author_id AS "authorId",author_type AS "authorType",body_md AS "bodyMd",created_at AS "createdAt"`
export function issues(ctx: Context) {
  const { app, db } = ctx
  for (const path of [base, project])
    app.get(path + '/issues', async (req) => {
      const f = filter.parse(req.query)
      const a = await actor(ctx, req, f.projectId)
      const filters = {
        project_id: params(req).projectId ?? f.projectId,
        state_id: f.stateId,
        priority: f.priority,
        assignee_id: f.assigneeId,
        reporter_id: f.reporterId,
        cycle_id: f.cycleId,
        module_id: f.moduleId
      }
      const where = sql.empty()
      for (const [key, v] of Object.entries(filters))
        if (v) where.append(sql` AND i.${sql.identifier(key)}=${v}`)
      if (f.stateGroup)
        where.append(
          sql` AND i.state_id IN (SELECT id FROM issue_states WHERE state_group=${f.stateGroup})`
        )
      if (f.labelId)
        where.append(
          sql` AND EXISTS(SELECT 1 FROM issue_labels l WHERE l.issue_id=i.id AND l.label_id=${f.labelId})`
        )
      return withLabels(
        db,
        await db.rows<Issue>(
          sql`SELECT ${fields} ${source(a)} ${where} ORDER BY i.updated_at DESC,i.sequence_id DESC,i.id`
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
  app.patch(path, async (req) => {
    const a = await actor(ctx, req)
    const patch = input.partial().parse(req.body)
    const row = await db.transaction(async (tx) => {
      const prev = await issue(tx, a, params(req).issueId, true)
      const i = { ...prev, ...patch }
      await validate(tx, a, i.projectId, patch)
      await tx.rows(
        sql`UPDATE issues SET title=${i.title},description_md=${i.descriptionMd},state_id=${i.stateId},priority=${i.priority},assignee_id=${i.assigneeId},cycle_id=${i.cycleId},module_id=${i.moduleId},due_date=${i.dueDate},updated_at=${now()} WHERE id=${i.id}`
      )
      if (patch.labelIds) await setLabels(tx, i.projectId, i.id, patch.labelIds)
      return issue(tx, a, i.id)
    })
    return changed(ctx, a, row)
  })
  app.delete(path, async (req) => {
    const a = await actor(ctx, req)
    const row = await issue(db, a, params(req).issueId)
    await destructive(ctx, req, a, row.projectId, row.id)
    await db.rows(sql`DELETE FROM issues WHERE id=${row.id}`)
    await changed(ctx, a, row)
    return { id: row.id }
  })
  app.get(path + '/comments', async (req) => {
    const row = await issue(db, await actor(ctx, req), params(req).issueId)
    return db.rows(
      sql`SELECT ${commentFields} FROM issue_comments WHERE issue_id=${row.id} ORDER BY created_at,id`
    )
  })
  app.post(path + '/comments', async (req) => {
    const a = await actor(ctx, req)
    const row = await issue(db, a, params(req).issueId)
    const { bodyMd } = z.strictObject({ bodyMd: bodyText }).parse(req.body)
    const comment = await db.one(
      sql`INSERT INTO issue_comments(id,issue_id,author_id,author_type,body_md) VALUES(${randomUUID()},${row.id},${a.user.id},'user',${bodyMd}) RETURNING ${commentFields}`
    )
    await changed(ctx, a, row)
    return comment
  })
}
