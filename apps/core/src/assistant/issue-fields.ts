import type { Issue } from '@aibo/protocol'
import { absoluteDay, type Arguments } from './toolkit.ts'
import { moveIssue } from './actions.ts'
import { sql } from '../../db/connect.ts'
import { localDay } from '../apps/clock.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { membership } from '../security/identity.ts'
import { list } from '../work/common.ts'
import { editIssue, issue } from '../work/issues.ts'
import type { Detailed } from '../work/plane-details.ts'
import type { Answer } from './grounding.ts'
import { scrub } from './model.ts'

const priorities = { urgent: '긴급', high: '높음', medium: '보통', low: '낮음', none: '없음' }

function display(name: string) {
  return scrub(name.replace(/\S+@\S+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu, '[가림]'))
    .replace(/\s+/gu, ' ')
    .trim()
}

async function facts(ctx: Context, a: Actor, row: Detailed, requested: string[]) {
  const lines = [row.issueKey + (row.archivedAt ? ' (보관됨)' : '')]
  if (requested.includes('summary')) {
    lines.push(scrub(row.title).slice(0, 140))
    if (row.descriptionMd) lines.push(scrub(row.descriptionMd).slice(0, 6000))
  }
  if (requested.includes('state')) {
    const state = await ctx.db.one<{ name: string }>(
      sql`SELECT name FROM issue_states WHERE project_id=${row.projectId} AND id=${row.stateId}`
    )
    lines.push('상태 · ' + (state ? display(state.name) : '미정'))
  }
  if (requested.includes('assignee')) {
    const people = row.assigneeIds.length
      ? await ctx.db.rows<{ name: string }>(
          sql`SELECT u.name FROM workspace_members m JOIN users u ON u.id=m.user_id
          WHERE m.workspace_id=${a.workspaceId} AND u.id IN (${list(row.assigneeIds)}) ORDER BY u.name,u.id`
        )
      : []
    lines.push('담당자 · ' + (people.map((u) => display(u.name)).join(', ') || '미지정'))
  }
  if (requested.includes('dueDate')) lines.push('마감일 · ' + (row.dueDate ?? '미정'))
  if (requested.includes('labels')) {
    const labels = row.labelIds.length
      ? await ctx.db.rows<{ name: string }>(
          sql`SELECT name FROM labels WHERE id IN (${list(row.labelIds)}) ORDER BY name`
        )
      : []
    lines.push('라벨 · ' + (labels.map((l) => display(l.name)).join(', ') || '없음'))
  }
  if (requested.includes('priority')) lines.push('우선순위 · ' + priorities[row.priority])
  if (requested.includes('comments')) {
    const comments = await ctx.db.rows<{ name: string | null; type: string; at: string; text: string }>(
      sql`SELECT u.name,c.author_type AS type,c.created_at AS at,c.body_md AS text FROM issue_comments c
        LEFT JOIN users u ON u.id=c.author_id WHERE c.issue_id=${row.id} ORDER BY c.created_at DESC,c.id LIMIT 20`
    )
    for (const c of comments.reverse())
      lines.push(
        `댓글 · ${c.type === 'aibo' ? '아이보' : display(c.name ?? '')} ${c.at.slice(0, 16)}\n` +
          scrub(c.text).slice(0, 1200)
      )
    if (!comments.length) lines.push('댓글 · 없음')
  }
  return lines.join('\n')
}

export type IssueContext = { visible?: string; recent?: string; requireVisible?: boolean }
export async function resolveIssue(
  ctx: Context,
  a: Actor,
  p: string,
  target: string,
  source: IssueContext,
  forEdit = false
) {
  await membership(ctx.db, a, a.workspaceId, forEdit, p)
  const ref = target === 'visible' || target === 'recent'
  const current = ref ? source[target] : undefined
  if (ref && !current) return
  const found = await ctx.db.one<{ id: string }>(
    sql`SELECT id FROM active_issues WHERE project_id=${p} AND ${ref ? sql`id=${current}` : sql`issue_key=${target.toUpperCase()}`}`
  )
  if (!found && target === 'visible' && source.requireVisible) fail(404, 'unknown_issue')
  if (!found) return
  const row = await issue(ctx.db, a, found.id)
  if (row.projectId !== p || (!ref && row.issueKey !== target.toUpperCase())) fail(404, 'unknown_issue')
  return row
}
export async function issueFields(
  ctx: Context,
  a: Actor,
  p: string,
  request:
    { name: 'inspect'; args: Arguments<'inspect'> } | { name: 'update'; args: Arguments<'update'> },
  source: IssueContext
): Promise<Answer & { refused?: true }> {
  const editing = request.name === 'update'
  const row = await resolveIssue(ctx, a, p, request.args.target, source, editing)
  if (!row) return { text: '어떤 이슈인지 확인할 수 없어요. 이슈를 열거나 번호를 알려 주세요.' }
  const opening = request.name === 'inspect' && request.args.open
  const reply = (text: string): Answer => ({
    text,
    ...(opening || source.visible !== row.id ? { target: { tabId: 'issues', blockId: row.id } } : {}),
    ...(opening ? { reveal: true } : {}),
    links: [{ kind: 'issue', id: row.id, label: row.issueKey }]
  })
  if (request.name === 'inspect')
    return reply(
      await facts(ctx, a, row, request.args.fields ?? ['state', 'assignee', 'dueDate', 'priority'])
    )
  const refused = (text: string) => ({ ...reply(text), refused: true as const })
  if (row.archivedAt) return refused('보관한 이슈는 변경할 수 없어요. 먼저 보관을 해제해 주세요.')
  const { dueDate, priority, state } = request.args
  if (state) return moveIssue(ctx, a, p, row, state)
  const change: { dueDate: string | null } | { priority: Issue['priority'] } = priority
    ? { priority }
    : { dueDate: dueDate ? absoluteDay(dueDate, localDay(new Date())) : null }
  if ('dueDate' in change && change.dueDate && row.startDate && change.dueDate < row.startDate)
    return refused('마감일을 바꾸지 않았어요. 시작일(' + row.startDate + ')보다 이른 날짜예요.')
  const date = 'dueDate' in change
  const name = date ? '마감일' : '우선순위'
  const value = date ? (change.dueDate ?? '없음') : priorities[change.priority]
  const result = row.issueKey + ' ' + name + ' · ' + value
  if (date ? row.dueDate === change.dueDate : row.priority === change.priority)
    return reply('이미 같은 값이에요.\n' + result)
  await ctx.security.guard(a, {
    tier: 1,
    action: date ? 'issue.dueDate' : 'issue.priority',
    projectId: p,
    label: row.issueKey + ' ' + name + ' 변경',
    payload: { issueId: row.id, ...change }
  })
  try {
    await editIssue(ctx, a, row.id, change, row)
  } catch (error) {
    if ((error as { code?: string }).code === 'edit_conflict')
      return refused('그사이 이슈가 바뀌어 저장하지 않았어요. 현재 내용을 확인해 주세요.')
    throw error
  }
  return reply('변경했어요.\n' + result)
}
