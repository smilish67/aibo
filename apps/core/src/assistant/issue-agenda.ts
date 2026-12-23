import { absoluteDay, type Arguments } from './toolkit.ts'
import type { SQL } from 'drizzle-orm'
import { tr, word } from '@aibo/words'
import { stateName } from '../work/catalog.ts'
import { sql, type Query } from '../../db/connect.ts'
import { localDay } from '../apps/clock.ts'
import type { Actor } from '../contract.ts'
import { assistantIssueTitle } from './actions.ts'

type Row = {
  id: string
  key: string
  title: string
  linked?: true
  state: string
  dueDate: string | null
  priority: string
}
type Agenda = {
  label: string
  /** Whatever is not finished, with no other condition. */
  open: boolean
  total: number
  start: number
  rows: Row[]
}

type Filter = Arguments<'briefing'>
const stateLabels = {
  backlog: word('Backlog'),
  unstarted: word('To do'),
  started: word('In progress'),
  completed: word('Done'),
  cancelled: word('Cancelled§status')
}
const priorityLabels = {
  urgent: word('Urgent'),
  high: word('High'),
  medium: word('Medium'),
  low: word('Low'),
  none: word('Not set§undecided')
}

export async function issueAgenda(
  ctx: { db: Query },
  a: Actor,
  p: string,
  q: Filter,
  start = q.start ?? 1
): Promise<Agenda> {
  const labels: string[] = []
  const where = sql.empty()
  function add(label: string, condition: SQL) {
    labels.push(label)
    where.append(sql` AND (${condition})`)
  }
  const when = q.due
  const today = localDay(new Date())
  if (when === 'overdue') add(tr('Overdue (before {today})', { today }), sql`i.due_date < ${today}`)
  else if (when === 'undated') add(tr('No due date§agenda'), sql`i.due_date IS NULL`)
  else if (when === 'week' || when === 'nextWeek') {
    const monday = -((new Date(today).getUTCDay() + 6) % 7) + (when === 'nextWeek' ? 7 : 0)
    const shift = (n: number) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10)
    const from = shift(monday),
      to = shift(monday + 6)
    add(
      tr('Due {note} ({from} – {to})', {
        note: when === 'week' ? tr('this week') : tr('next week'),
        from,
        to
      }),
      sql`i.due_date BETWEEN ${from} AND ${to}`
    )
  } else if (when) {
    const date = absoluteDay(when, today)
    const relative =
      when === 'today'
        ? tr('today')
        : when === 'tomorrow'
          ? tr('tomorrow')
          : when === 'yesterday'
            ? tr('yesterday')
            : undefined
    add(
      relative ? tr('Due {relative} ({date})', { relative, date }) : tr('Due {date}', { date }),
      sql`i.due_date=${date}`
    )
  }
  if (q.assignee === 'mine')
    add(
      tr('Mine'),
      sql`i.assignee_id=${a.user.id} OR EXISTS (
    SELECT 1 FROM issue_assignees link WHERE link.issue_id=i.id AND link.user_id=${a.user.id})`
    )
  if (q.assignee === 'unassigned')
    add(
      tr('No assignee'),
      sql`i.assignee_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM issue_assignees link WHERE link.issue_id=i.id)`
    )
  if (q.priority === 'highOrUrgent')
    add(tr('Priority urgent or high'), sql`i.priority IN ('urgent','high')`)
  else if (q.priority)
    add(
      tr('Priority {priorityLabels}', { priorityLabels: tr(priorityLabels[q.priority]) }),
      sql`i.priority=${q.priority}`
    )
  if (q.state === 'all') labels.push(tr('All'))
  else if (!q.state || q.state === 'open')
    add(tr('Open§unfinished'), sql`s.state_group NOT IN ('completed','cancelled')`)
  else add(tr(stateLabels[q.state]), sql`s.state_group=${q.state}`)

  // Keep the count and page in one snapshot, including offsets past the last match.
  const order = sql`ORDER BY "dueDate" ASC NULLS LAST,
    CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, sequence_id`
  const result = await ctx.db.rows<Omit<Row, 'title'> & { title: string | null; total: number }>(sql`
    WITH matches AS (
      SELECT i.id,i.issue_key AS key,${assistantIssueTitle} AS title,s.name AS state,i.due_date AS "dueDate",i.priority,i.sequence_id
      FROM active_issues i JOIN issue_states s ON s.project_id=i.project_id AND s.id=i.state_id
      JOIN projects p ON p.id=i.project_id AND p.workspace_id=${a.workspaceId}
      JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=${a.user.id}
      LEFT JOIN issue_details d ON d.issue_id=i.id
      WHERE i.project_id=${p} AND p.archived_at IS NULL AND d.archived_at IS NULL ${where}
    )
    SELECT total,id,key,title,state,"dueDate",priority
    FROM (SELECT CAST(count(*) AS INTEGER) AS total FROM matches) counts
    LEFT JOIN (SELECT * FROM matches ${order} LIMIT 12 OFFSET ${start - 1}) page ON TRUE
    ${order}`)
  const rows = result
    .filter((r) => r.id !== null)
    .map<Row>(({ total, title, state, ...row }) => ({
      ...row,
      state: stateName(state),
      ...(title === null ? { title: tr('Linked issues'), linked: true as const } : { title })
    }))
  return {
    label: tr('Issues: {labels}', { labels: labels.join(' · ') }),
    open: labels.length === 1 && (q.state ?? 'open') === 'open',
    total: result[0].total,
    start,
    rows
  }
}
