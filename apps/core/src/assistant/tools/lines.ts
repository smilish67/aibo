import type { SQL } from 'drizzle-orm'
import type { AssistantLink } from '@aibo/protocol'
import { sql, type Query } from '../../../db/connect.ts'
import type { Actor } from '../../contract.ts'
import { stateName } from '../../work/catalog.ts'
import { list } from '../../work/common.ts'
import { issueLink } from '../issue-link.ts'
import { whoIs } from '../reading.ts'
import { scrub } from '../../secrets.ts'

// One issue in one line. What Aibo is told at the start, finds, and gets back after a change looks
// the same everywhere, so it can be compared at a glance, by a person as well as by a model.

export type IssueRow = {
  id: string
  key: string
  title: string
  project: string
  /** What the project calls the state, and which of the five kinds it is. */
  state: string
  step: 'backlog' | 'unstarted' | 'started' | 'completed' | 'cancelled'
  due: string | null
  priority: string
  parent: string | null
  people: string[]
  archived?: boolean
}
/** The most pressing first: late and soon, then what counts, then what is under way. */
export const pressing = sql`CASE WHEN s.state_group IN ('completed','cancelled') THEN 1 ELSE 0 END,
  CASE WHEN i.due_date IS NULL THEN 1 ELSE 0 END,i.due_date,
  CASE i.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
  CASE s.state_group WHEN 'started' THEN 0 WHEN 'unstarted' THEN 1 ELSE 2 END,i.sequence_id`

/** Issues this person may see, in any project of theirs unless one is named. `where` may speak of
 * i (the issue), s (its state), d (its details) and p (its project). */
export async function issueRows(
  db: Query,
  a: Actor,
  {
    project,
    where = sql.empty(),
    limit = 20,
    offset = 0,
    archived = false
  }: { project?: string; where?: SQL; limit?: number; offset?: number; archived?: boolean }
): Promise<{ rows: IssueRow[]; total: number }> {
  const scope = sql`FROM active_issues i
    JOIN projects p ON p.id=i.project_id AND p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL
    JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=${a.user.id}
    JOIN issue_states s ON s.project_id=i.project_id AND s.id=i.state_id
    LEFT JOIN issue_details d ON d.issue_id=i.id
    LEFT JOIN active_issues up ON up.id=d.parent_id
    WHERE ${archived ? sql`1=1` : sql`d.archived_at IS NULL`} ${project ? sql`AND i.project_id=${project}` : sql.empty()} ${where}`
  const rows = await db.rows<
    Omit<IssueRow, 'people'> & { assignee: string | null; archivedAt: string | null }
  >(
    sql`SELECT i.id,i.issue_key AS "key",i.title,i.project_id AS project,s.name AS state,
      s.state_group AS step,i.due_date AS due,i.priority,up.issue_key AS parent,i.assignee_id AS assignee,
      d.archived_at AS "archivedAt"
      ${scope} ORDER BY ${pressing} LIMIT ${limit} OFFSET ${offset}`
  )
  const [{ total }] = await db.rows<{ total: number }>(
    sql`SELECT CAST(count(*) AS INTEGER) AS total ${scope}`
  )
  const assigned = rows.length
    ? await db.rows<{ issue: string; id: string }>(sql`SELECT issue_id AS issue,user_id AS id
        FROM issue_assignees WHERE issue_id IN (${list(rows.map((row) => row.id))}) ORDER BY position,user_id`)
    : []
  const nameOf = await whoIs(
    db,
    a,
    assigned.map((one) => one.id)
  )
  return {
    total,
    rows: rows.map(({ assignee, archivedAt, ...row }) => ({
      ...row,
      ...(archivedAt ? { archived: true } : {}),
      title: scrub(row.title),
      state: stateName(row.state),
      people: assigned.filter((one) => one.issue === row.id).map((one) => nameOf(one.id))
    }))
  }
}

/** DR-3 Login screen · In progress · due 2026-12-30 · high · Minsu · part of DR-1 */
export function issueLine(row: IssueRow, today: string, project?: string) {
  const over = row.step === 'completed' || row.step === 'cancelled'
  return [
    row.key + ' ' + row.title.replace(/\s+/g, ' ').slice(0, 120),
    row.state,
    row.due && (row.due < today && !over ? 'overdue since ' : 'due ') + row.due,
    row.priority === 'none' ? '' : row.priority,
    row.people.length ? row.people.join(', ') : over ? '' : 'nobody',
    row.parent && 'part of ' + row.parent,
    row.archived && 'archived',
    project
  ]
    .filter(Boolean)
    .join(' · ')
}
export const issueLinks = (rows: IssueRow[]): AssistantLink[] =>
  rows.map((row) => issueLink({ id: row.id, issueKey: row.key }, row.title))
