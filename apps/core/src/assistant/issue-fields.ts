import type { Issue } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { stateName } from '../work/catalog.ts'
import { hidden } from './hidden.ts'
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

const priorities = {
  urgent: word('Urgent'),
  high: word('High'),
  medium: word('Medium'),
  low: word('Low'),
  none: word('None')
}

function display(name: string) {
  return scrub(name.replace(/\S+@\S+|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/giu, hidden()))
    .replace(/\s+/gu, ' ')
    .trim()
}

async function facts(ctx: Context, a: Actor, row: Detailed, requested: string[]) {
  const lines = [row.issueKey + (row.archivedAt ? ' ' + tr('(archived)') : '')]
  if (requested.includes('summary')) {
    lines.push(scrub(row.title).slice(0, 140))
    if (row.descriptionMd) lines.push(scrub(row.descriptionMd).slice(0, 6000))
  }
  if (requested.includes('state')) {
    const state = await ctx.db.one<{ name: string }>(
      sql`SELECT name FROM issue_states WHERE project_id=${row.projectId} AND id=${row.stateId}`
    )
    lines.push(
      tr('Status · {note}', { note: state ? display(stateName(state.name)) : tr('Not set§undecided') })
    )
  }
  if (requested.includes('assignee')) {
    const people = row.assigneeIds.length
      ? await ctx.db.rows<{ name: string }>(
          sql`SELECT u.name FROM workspace_members m JOIN users u ON u.id=m.user_id
          WHERE m.workspace_id=${a.workspaceId} AND u.id IN (${list(row.assigneeIds)}) ORDER BY u.name,u.id`
        )
      : []
    lines.push(
      tr('Assignees · {note}', { note: people.map((u) => display(u.name)).join(', ') || tr('Not set') })
    )
  }
  if (requested.includes('dueDate'))
    lines.push(tr('Due date · {note}', { note: row.dueDate ?? tr('Not set§undecided') }))
  if (requested.includes('labels')) {
    const labels = row.labelIds.length
      ? await ctx.db.rows<{ name: string }>(
          sql`SELECT name FROM labels WHERE id IN (${list(row.labelIds)}) ORDER BY name`
        )
      : []
    lines.push(
      tr('Labels · {note}', { note: labels.map((l) => display(l.name)).join(', ') || tr('None') })
    )
  }
  if (requested.includes('priority'))
    lines.push(tr('Priority · {priorities}', { priorities: tr(priorities[row.priority]) }))
  if (requested.includes('comments')) {
    const comments = await ctx.db.rows<{ name: string | null; type: string; at: string; text: string }>(
      sql`SELECT u.name,c.author_type AS type,c.created_at AS at,c.body_md AS text FROM issue_comments c
        LEFT JOIN users u ON u.id=c.author_id WHERE c.issue_id=${row.id} ORDER BY c.created_at DESC,c.id LIMIT 20`
    )
    for (const c of comments.reverse())
      lines.push(
        tr('Comment · {note} {at}\n{scrub}', {
          note: c.type === 'aibo' ? tr('Aibo') : display(c.name ?? ''),
          at: c.at.slice(0, 16),
          scrub: scrub(c.text).slice(0, 1200)
        })
      )
    if (!comments.length) lines.push(tr('Comments · none'))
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
  if (!row) return { text: tr("I can't tell which issue you mean. Open it or tell me its number.") }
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
  if (row.archivedAt)
    return refused(tr("An archived issue can't be changed. Take it out of the archive first."))
  const { dueDate, priority, state } = request.args
  if (state) return moveIssue(ctx, a, p, row, state)
  const change: { dueDate: string | null } | { priority: Issue['priority'] } = priority
    ? { priority }
    : { dueDate: dueDate ? absoluteDay(dueDate, localDay(new Date())) : null }
  if ('dueDate' in change && change.dueDate && row.startDate && change.dueDate < row.startDate)
    return refused(
      tr("I didn't change the due date. It would be before the start date ({startDate}).", {
        startDate: row.startDate
      })
    )
  const date = 'dueDate' in change
  const name = date ? tr('Due date') : tr('Priority')
  const value = date ? (change.dueDate ?? tr('None')) : tr(priorities[change.priority])
  const result = row.issueKey + ' ' + name + ' · ' + value
  if (date ? row.dueDate === change.dueDate : row.priority === change.priority)
    return reply(tr('It already has that value.\n{result}', { result }))
  await ctx.security.guard(a, {
    tier: 1,
    action: date ? 'issue.dueDate' : 'issue.priority',
    projectId: p,
    label: tr('Change {name} of {issueKey}', { issueKey: row.issueKey, name }),
    payload: { issueId: row.id, ...change }
  })
  try {
    await editIssue(ctx, a, row.id, change, row)
  } catch (error) {
    if ((error as { code?: string }).code === 'edit_conflict')
      return refused(
        tr('The issue changed in the meantime, so nothing was saved. Look at it as it is now.')
      )
    throw error
  }
  return reply(tr('Changed.\n{result}', { result }))
}
