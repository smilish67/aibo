import { isDeepStrictEqual } from 'node:util'
import { Id, type AssistantSubject } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { assistantIssueTitle, issueLink } from './actions.ts'
import type { Answer } from './grounding.ts'
import { issueAgenda } from './issue-agenda.ts'
import type { Arguments, Call } from './toolkit.ts'
import { scrub } from './model.ts'
import { report, StaleReview } from './reports.ts'

// Only native, read-only queries can be paged. This is short lived and scoped to one
// user, project, device and work area. It is never a prompt for a model or a write.
export type IssuePage = {
  query: Arguments<'briefing'>
  ids: string[]
  start: number
  total: number
  reportId?: string
}

const compact = (s: string, limit: number) => {
  const chars = Array.from(scrub(s).replace(/\s+/gu, ' ').trim())
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join('')
}
const cell = (s: string) => compact(s, 255).replace(/([\\|*_~<>\[\]\x60])/gu, '\\$1')
const priority = new Map([
  ['urgent', word('Urgent')],
  ['high', word('High')],
  ['medium', word('Medium')],
  ['low', word('Low')],
  ['none', word('Not set§undecided')]
])
// A visible report outranks the last chat answer. Read the immutable order of
// references, not a newly sorted list, rendered Markdown or a title supplied by a client.
async function issueOrder(ctx: Context, a: Actor, p: string, reportId: string) {
  const row = await ctx.db.one<{ payload: string }>(sql`SELECT payload_json AS payload FROM board_cards
    WHERE id=${reportId} AND project_id=${p} AND card_type='artifact' AND removed_at IS NULL
      AND personal=1 AND created_by=${a.user.id}`)
  if (!row) return
  const data = JSON.parse(row.payload)
  if (data.basis !== 'project' || data.artifactType !== 'document' || !Array.isArray(data.sources))
    return
  if (
    !data.sources.every(
      (v: unknown) =>
        v &&
        typeof v === 'object' &&
        'kind' in v &&
        v.kind === 'issue' &&
        'id' in v &&
        Id.safeParse(v.id).success
    )
  )
    return
  return data.sources.map((source: { id: string }) => source.id) as string[]
}

async function openIssue(
  ctx: Context,
  p: string,
  ids: string[] | undefined,
  n: number
): Promise<Answer> {
  if (!ids?.length)
    return {
      text: tr("Couldn't find the list this goes by. Look at the list again or open the report.")
    }
  const id = ids[n - 1]
  if (!id) return { text: tr('This list has {count} {count/issue/issues}.', { count: ids.length }) }
  const row = await ctx.db.one<{
    id: string
    issueKey: string
    title: string | null
  }>(sql`SELECT i.id,i.issue_key AS "issueKey",${assistantIssueTitle} AS title
    FROM active_issues i LEFT JOIN issue_details d ON d.issue_id=i.id
    WHERE i.id=${id} AND i.project_id=${p} AND d.archived_at IS NULL`)
  if (!row) return { text: tr("That issue can't be opened now. Look in the archive or the trash.") }
  return {
    text: tr('This is issue {issueKey}.', { issueKey: row.issueKey }),
    links: [issueLink(row, row.title && compact(row.title, 150))],
    target: { tabId: 'issues', blockId: row.id },
    reveal: true
  }
}

export async function issueBriefing(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  request: Extract<Call, { name: 'briefing' | 'next' | 'position' }>,
  subject?: AssistantSubject,
  prior?: IssuePage,
  /** The agent tells the user itself. Looking at a list leaves nothing behind. */
  told = false
): Promise<{ answer: Answer; page?: IssuePage; facts?: unknown }> {
  const visible = subject?.kind === 'report' ? subject.id : undefined
  if (request.name === 'position') {
    const reportId = visible ?? prior?.reportId
    const ids = reportId ? await issueOrder(ctx, a, p, reportId) : prior?.ids
    return {
      answer: await openIssue(ctx, p, ids, request.args.index),
      page: !visible || prior?.reportId === visible ? prior : undefined
    }
  }
  const more = request.name === 'next'
  if (
    more &&
    (!prior ||
      (visible &&
        (prior.reportId !== visible ||
          !isDeepStrictEqual(await issueOrder(ctx, a, p, visible), prior.ids))))
  )
    return {
      answer: { text: tr("I can't go on with the list of this report. Tell me again what to look for.") }
    }
  let changed = false
  if (more && prior) {
    // An insertion or a change of priority can shift every following row.
    // Do not silently skip issues or present the same ones twice.
    const previous = await issueAgenda(ctx, a, p, prior.query, prior.start)
    changed =
      previous.total !== prior.total ||
      !isDeepStrictEqual(
        previous.rows.map((r) => r.id),
        prior.ids
      )
    if (!changed && prior.start + prior.ids.length > prior.total)
      return { answer: { text: tr('That was the last issue of this list.') }, page: prior }
  }
  const query = request.name === 'briefing' ? request.args : prior!.query
  const offset = more && prior ? (changed ? 1 : prior.start + prior.ids.length) : undefined
  const page = await issueAgenda(ctx, a, p, query, offset)
  const { total, start, rows, label } = page
  if (!rows.length)
    return {
      answer: {
        text: total
          ? tr('{label}: {total} in all. Nothing from number {start} on.', { label, total, start })
          : page.open
            ? tr('No issues are left in this project.')
            : tr('{label}: none.', { label })
      }
    }

  const facts = {
    label,
    total,
    start,
    issues: rows.map(({ key, title, state, dueDate, priority }) => ({
      key,
      title,
      state,
      dueDate,
      priority
    }))
  }
  const end = start + rows.length - 1
  const partial = start !== 1 || total !== rows.length
  const info: IssuePage = { query, start, total, ids: rows.map((r) => r.id) }
  const links = rows.map((r) =>
    issueLink({ id: r.id, issueKey: r.key }, r.linked ? null : compact(r.title, 140))
  )
  const form = query.format
  const headline = tr('{label}: {total}.', { label, total })
  if (form === 'count') return { answer: { text: headline }, facts: { label, total } }
  const details = rows.map(
    (r) =>
      r.key +
      ' · ' +
      compact(r.title, 70) +
      ' — ' +
      compact(r.state, 24) +
      (r.dueDate ? ' ' + tr('· due {dueDate}', { dueDate: r.dueDate }) : ' ' + tr('· no due date'))
  )
  if (form === 'speech')
    return {
      page: info,
      facts,
      answer: {
        text: rows.length === 1 ? details[0] : headline,
        links: rows.length <= 3 ? links : undefined
      }
    }
  if (told)
    return {
      page: info,
      facts: {
        ...facts,
        ...(changed ? { note: 'The list changed. This starts from the first again.' } : {})
      },
      answer: {
        text: headline,
        links:
          rows.length <= 3 ? links : [{ kind: 'section', section: 'issues', label: tr('See issues') }]
      }
    }
  if (form !== 'report' && !changed && !partial && rows.length <= 3 && details.join('').length < 245)
    return { page: info, facts, answer: { text: details.join('\n'), links } }

  const summary =
    (changed ? tr('The list changed, so I started again from the first one.') + ' ' : '') +
    label +
    (partial
      ? ' ' + tr('Showing {start} to {end} of {total}.', { total, start, end })
      : ' ' + tr('Showing all {total}.', { total })) +
    (end < total ? ' ' + tr('Say “show the rest” for more.') : '')
  const body = [
    '# ' + cell(label),
    '',
    summary,
    '',
    tr('| Issue | Title | Status | Due | Priority |'),
    '| --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        '| ' +
        [
          cell(r.key),
          cell(r.title),
          cell(r.state),
          r.dueDate ?? tr('Not set§undecided'),
          tr(priority.get(r.priority) ?? 'Not set§undecided')
        ].join(' | ') +
        ' |'
    ),
    '',
    tr('> The list as it was when you asked. Press a number to see the issue as it is now.')
  ].join('\n')
  const result = await report(
    ctx,
    a,
    p,
    id,
    label,
    body,
    [],
    'project',
    links,
    undefined,
    async (tx) => {
      const fresh = await issueAgenda({ db: tx }, a, p, query, offset)
      if (!isDeepStrictEqual(page, fresh)) throw new StaleReview()
    }
  )
  const first = result.links?.[0]
  if (first?.kind === 'report') {
    info.reportId = first.id
    // The report itself keeps every source. Do not fill the conversation
    // with an arbitrary subset of the links below the table.
    result.links = [first]
  }
  return { page: info, facts, answer: { ...result, text: summary } }
}
