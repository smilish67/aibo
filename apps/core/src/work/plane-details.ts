import { randomUUID } from 'node:crypto'
import { Id, type Issue } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor } from '../contract.ts'
import { list, now } from './common.ts'

const references = z
  .array(Id)
  .max(64)
  .refine((ids) => new Set(ids).size === ids.length)
const webLink = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value)
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    } catch {
      return false
    }
  })
export const attributes = {
  parentId: Id.nullish(),
  startDate: z.iso.date().nullish(),
  sortOrder: z.number().min(-1e15).max(1e15).optional(),
  assigneeIds: references.optional(),
  relatedIds: references.optional(),
  attachmentIds: references.optional(),
  links: z.array(webLink).max(32).optional()
}
type Attributes = z.infer<z.ZodObject<typeof attributes>> & { archived?: boolean }
export type RecordRow = Issue & {
  parentId: string | null
  startDate: string | null
  archivedAt: string | null
  sortOrder: number
  linksJson: string | null
  relatedJson: string | null
  subscribed: number
}
export const details = (
  a: Actor
) => sql`d.parent_id AS "parentId",d.start_date AS "startDate",d.archived_at AS "archivedAt",
 COALESCE(d.sort_order,i.sequence_id * 1024.0) AS "sortOrder",d.links_json AS "linksJson",d.related_json AS "relatedJson",
 CASE WHEN EXISTS (SELECT 1 FROM issue_subscriptions s WHERE s.issue_id=i.id AND s.user_id=${a.user.id}) THEN 1 ELSE 0 END AS subscribed`
type Attachment = { id: string; filename: string }
function decodeLinks(raw: string | null) {
  const values = JSON.parse(raw ?? '[]') as (string | Attachment)[]
  return {
    links: values.filter((v) => typeof v === 'string'),
    attachments: values.filter((v) => typeof v !== 'string')
  }
}
type References = { parentId: string | null; relatedIds: string[] }
async function activeRefs(db: Query, refs: string[]) {
  const active = new Set<string>()
  const unique = [...new Set(refs)]
  for (let i = 0; i < unique.length; i += 400) {
    const matches = await db.rows<{ id: string }>(
      sql`SELECT id FROM active_issues WHERE id IN (${list(unique.slice(i, i + 400))})`
    )
    for (const row of matches) active.add(row.id)
  }
  return active
}
async function visible<T extends References>(db: Query, rows: T[]) {
  const refs = rows.flatMap((r) => (r.parentId ? [r.parentId, ...r.relatedIds] : r.relatedIds))
  if (!refs.length) return rows
  const ids = await activeRefs(db, refs)
  return rows.map((r) => ({
    ...r,
    parentId: r.parentId && ids.has(r.parentId) ? r.parentId : null,
    relatedIds: r.relatedIds.filter((id) => ids.has(id))
  }))
}
export async function hydrateVisible<T extends References>(db: Query, row: T) {
  return (await visible(db, [row]))[0]
}
export async function hydrate(db: Query, rows: RecordRow[], internal = false) {
  const labels = new Map<string, string[]>(),
    assignments = new Map<string, string[]>()
  for (let start = 0; start < rows.length; start += 400) {
    const ids = list(rows.slice(start, start + 400).map((row) => row.id))
    const entries = await db.rows<{ issue_id: string; value: string; kind: string }>(sql`
      SELECT issue_id,label_id AS value,'label' AS kind,0 AS pos FROM issue_labels WHERE issue_id IN (${ids})
      UNION ALL SELECT issue_id,user_id,'member',position FROM issue_assignees WHERE issue_id IN (${ids}) ORDER BY pos,value`)
    for (const entry of entries) {
      const map = entry.kind === 'label' ? labels : assignments
      const values = map.get(entry.issue_id) ?? []
      values.push(entry.value)
      map.set(entry.issue_id, values)
    }
  }
  const items = rows.map(({ linksJson, relatedJson, subscribed, ...row }) => ({
    ...row,
    sortOrder: Number(row.sortOrder),
    subscribed: !!subscribed,
    labelIds: labels.get(row.id) ?? [],
    assigneeIds: assignments.get(row.id) ?? (row.assigneeId ? [row.assigneeId] : []),
    ...decodeLinks(linksJson),
    relatedIds: JSON.parse(relatedJson ?? '[]') as string[]
  }))
  return internal ? items : visible(db, items)
}
export type Detailed = Awaited<ReturnType<typeof hydrate>>[number]

export async function saveDetails(
  tx: Query,
  a: Actor,
  projectId: string,
  id: string,
  data: Attributes & { assigneeId?: string | null; dueDate?: string | null },
  old?: Detailed
) {
  const start = data.startDate === undefined ? old?.startDate : data.startDate
  const end = data.dueDate === undefined ? old?.dueDate : data.dueDate
  if (start && end && start > end) fail(400, 'invalid_range')
  // Resolve only project files. The shared attachments table also holds private channel files.
  let files = old?.attachments ?? []
  if (data.attachmentIds) {
    files = data.attachmentIds.length
      ? await tx.rows<Attachment>(
          sql`SELECT id,filename FROM attachments WHERE workspace_id=${a.workspaceId} AND project_id=${projectId} AND message_id IS NULL AND storage_path=('project-' || id) AND id IN (${list(data.attachmentIds)}) ORDER BY filename,id`
        )
      : []
    if (files.length !== data.attachmentIds.length) fail(400, 'invalid_attachment')
  }
  const people =
    data.assigneeIds ??
    (data.assigneeId !== undefined ? (data.assigneeId ? [data.assigneeId] : []) : undefined)
  if (people) {
    await tx.rows(sql`DELETE FROM issue_assignees WHERE issue_id=${id}`)
    if (people.length)
      await tx.rows(
        sql`INSERT INTO issue_assignees(issue_id,user_id,position) VALUES ${sql.join(
          people.map((u, i) => sql`(${id},${u},${i})`),
          sql`,`
        )}`
      )
  }
  const refs = [...new Set([...(data.relatedIds ?? []), ...(data.parentId ? [data.parentId] : [])])]
  if (
    refs.length &&
    (refs.includes(id) ||
      (
        await tx.rows(
          sql`SELECT id FROM active_issues WHERE project_id=${projectId} AND id IN (${list(refs)})`
        )
      ).length !== refs.length)
  )
    fail(400, 'invalid_reference')
  if (
    data.parentId &&
    (await tx.one(sql`WITH RECURSIVE parents(id) AS (
    SELECT id FROM active_issues WHERE id=${data.parentId}
    UNION SELECT d.parent_id FROM issue_details d JOIN parents p ON p.id=d.issue_id WHERE d.parent_id IS NOT NULL
  ) SELECT id FROM parents WHERE id=${id}`))
  )
    fail(409, 'circular_parent')
  // A hidden parent is not selectable but remains part of the underlying
  // tree for cycle checks. Preserve hidden links when editing visible ones.
  let related = data.relatedIds ?? old?.relatedIds ?? []
  if (data.relatedIds && old?.relatedIds.length) {
    const active = await activeRefs(tx, old.relatedIds)
    related = [...related, ...old.relatedIds.filter((ref) => !active.has(ref))]
    if (related.length > 64) fail(409, 'related_limit')
  }
  const parent = data.parentId === undefined ? old?.parentId : data.parentId
  const archived = data.archived === undefined ? old?.archivedAt : data.archived ? now() : null
  await tx.rows(sql`INSERT INTO issue_details(issue_id,parent_id,start_date,archived_at,sort_order,links_json,related_json)
    VALUES(${id},${parent ?? null},${start ?? null},${archived ?? null},${data.sortOrder ?? old?.sortOrder ?? null},${JSON.stringify([...(data.links ?? old?.links ?? []), ...files])},${JSON.stringify(related)})
    ON CONFLICT(issue_id) DO UPDATE SET parent_id=excluded.parent_id,start_date=excluded.start_date,archived_at=excluded.archived_at,sort_order=excluded.sort_order,links_json=excluded.links_json,related_json=excluded.related_json`)
}

export async function recordChanges(tx: Query, a: Actor, row: Detailed, prev?: Detailed) {
  // History records metadata, never copies free-form bodies or external URLs.
  const changes: Record<string, unknown> = {}
  if (!prev) changes.created = true
  else
    for (const key of [
      'title',
      'descriptionMd',
      'assigneeIds',
      'stateId',
      'priority',
      'dueDate',
      'startDate',
      'moduleId',
      'cycleId',
      'labelIds',
      'parentId',
      'archivedAt',
      'links',
      'attachments',
      'relatedIds',
      'sortOrder'
    ] as const) {
      if (JSON.stringify(prev[key]) !== JSON.stringify(row[key]))
        changes[key] = ['title', 'descriptionMd', 'links', 'attachments'].includes(key)
          ? true
          : [prev[key], row[key]]
    }
  if (Object.keys(changes).length)
    await tx.rows(
      sql`INSERT INTO issue_activity(id,issue_id,actor_id,changes_json,created_at) VALUES (${randomUUID()},${row.id},${a.user.id},${JSON.stringify(changes)},${now()})`
    )
}
