import type { Issue } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { type Context, type Actor, fail } from '../contract.ts'
import { lockProject } from '../desk/access.ts'
import { changed, createIssue, issue } from '../work/issues.ts'
import { now } from '../work/common.ts'
import { states } from '../work/catalog.ts'
import { recordChanges } from '../work/plane-details.ts'
import type { Answer } from './grounding.ts'

// Promotion can copy conversation text into i.title. The original message
// remains a source even after deletion or loss of access to its channel.
export const assistantIssueTitle = sql`CASE WHEN i.id IN (
  SELECT linked_issue_id FROM messages WHERE linked_issue_id IS NOT NULL
) THEN NULL ELSE i.title END`

export function issueTitle(tx: Query, p: string, id: string) {
  return tx.one<{ title: string | null }>(
    sql`SELECT ${assistantIssueTitle} AS title FROM issues i WHERE i.id=${id} AND i.project_id=${p}`
  )
}

// A native Issue (including a fresh promotion) is safe to link by key alone.
// Only include a title explicitly selected for assistant use.
export const issueLink = (row: Pick<Issue, 'id' | 'issueKey'>, title?: string | null) => ({
  kind: 'issue' as const,
  id: row.id,
  label: title ? row.issueKey + ' · ' + title.slice(0, 200) : row.issueKey
})
const target = (row: Issue) => ({ tabId: 'issues', blockId: row.id })
const guard = (ctx: Context, a: Actor, projectId: string, action: string, label: string) =>
  ctx.security.guard(a, { tier: 1, projectId, action, label })

export async function addIssue(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  title: string
): Promise<Answer> {
  await guard(ctx, a, p, 'issue.create', tr('Create issue'))
  const { row, added, visibleTitle } = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const prior = await issueTitle(tx, p, id)
    if (prior) {
      const row = await issue(tx, a, id)
      if (row.title !== title || row.reporterId !== a.user.id) fail(409, 'idempotency_conflict')
      return { row, added: false, visibleTitle: prior.title }
    }
    return { row: await createIssue(tx, a, p, { title }, id), added: true, visibleTitle: title }
  })
  if (added) await changed(ctx, a, row)
  return {
    text:
      row.issueKey +
      (visibleTitle ? ' · ' + visibleTitle : '') +
      (added ? tr(' created.') : tr(' already exists.')),
    target: target(row),
    links: [issueLink(row, visibleTitle)]
  }
}

export async function moveIssue(
  ctx: Context,
  a: Actor,
  p: string,
  prev: Issue,
  group: string
): Promise<Answer> {
  await guard(ctx, a, p, 'issue.state', tr('Change status of {issueKey}', { issueKey: prev.issueKey }))
  const { row, name, updated, title } = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const row = await issue(tx, a, prev.id, true)
    if (row.projectId !== p) fail(404, 'unknown_issue')
    const state = (await states(tx, p)).find((s) => s.stateGroup === group) ?? fail(409, 'missing_state')
    const title = (await issueTitle(tx, p, row.id))?.title
    if (row.stateId === state.id) return { row, name: state.name, updated: false, title }
    if (row.stateId !== prev.stateId) fail(409, 'issue_changed')
    await tx.rows(
      sql`UPDATE issues SET state_id=${state.id},updated_at=${now()} WHERE id=${row.id} AND project_id=${p}`
    )
    const saved = await issue(tx, a, row.id)
    await recordChanges(tx, a, saved, row)
    return { row: saved, name: state.name, updated: true, title }
  })
  if (updated) await changed(ctx, a, row)
  return {
    text:
      row.issueKey +
      (updated ? tr(' is now “{name}”.', { name }) : tr(' is already “{name}”.', { name })),
    target: target(row),
    links: [issueLink(row, title)]
  }
}
