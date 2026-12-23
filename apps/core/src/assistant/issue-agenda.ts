import { absoluteDay, type Arguments } from './toolkit.ts'
import type { SQL } from 'drizzle-orm'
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
type Agenda = { label: string; total: number; start: number; rows: Row[] }

type Filter = Arguments<'briefing'>
const stateLabels = {
  backlog: '백로그',
  unstarted: '예정',
  started: '진행 중',
  completed: '완료',
  cancelled: '취소'
}
const priorityLabels = { urgent: '긴급', high: '높음', medium: '보통', low: '낮음', none: '미정' }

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
  if (when === 'overdue') add('기한 지남 (' + today + ' 이전)', sql`i.due_date < ${today}`)
  else if (when === 'undated') add('기한 없음', sql`i.due_date IS NULL`)
  else if (when === 'week' || when === 'nextWeek') {
    const monday = -((new Date(today).getUTCDay() + 6) % 7) + (when === 'nextWeek' ? 7 : 0)
    const shift = (n: number) => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10)
    const from = shift(monday),
      to = shift(monday + 6)
    add(
      (when === 'week' ? '이번 주' : '다음 주') + ' 마감 (' + from + ' ~ ' + to + ')',
      sql`i.due_date BETWEEN ${from} AND ${to}`
    )
  } else if (when) {
    const date = absoluteDay(when, today)
    const relative =
      when === 'today'
        ? '오늘'
        : when === 'tomorrow'
          ? '내일'
          : when === 'yesterday'
            ? '어제'
            : undefined
    add(relative ? relative + ' 마감 (' + date + ')' : date + ' 마감', sql`i.due_date=${date}`)
  }
  if (q.assignee === 'mine')
    add(
      '내 담당',
      sql`i.assignee_id=${a.user.id} OR EXISTS (
    SELECT 1 FROM issue_assignees link WHERE link.issue_id=i.id AND link.user_id=${a.user.id})`
    )
  if (q.assignee === 'unassigned')
    add(
      '담당자 없음',
      sql`i.assignee_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM issue_assignees link WHERE link.issue_id=i.id)`
    )
  if (q.priority === 'highOrUrgent') add('우선순위 긴급·높음', sql`i.priority IN ('urgent','high')`)
  else if (q.priority) add('우선순위 ' + priorityLabels[q.priority], sql`i.priority=${q.priority}`)
  if (q.state === 'all') labels.push('전체')
  else if (!q.state || q.state === 'open')
    add('미완료', sql`s.state_group NOT IN ('completed','cancelled')`)
  else add(stateLabels[q.state], sql`s.state_group=${q.state}`)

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
    .map<Row>(({ total, title, ...row }) =>
      title === null ? { ...row, title: '연결된 이슈', linked: true } : { ...row, title }
    )
  return { label: labels.join(' · ') + ' 이슈', total: result[0].total, start, rows }
}
