import { isDeepStrictEqual } from 'node:util'
import { Id, type AssistantSubject } from '@aibo/protocol'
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
  ['urgent', '긴급'],
  ['high', '높음'],
  ['medium', '보통'],
  ['low', '낮음'],
  ['none', '미정']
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
    return { text: '기준이 될 이슈 목록을 찾지 못했어요. 목록을 다시 보거나 보고서를 열어 주세요.' }
  const id = ids[n - 1]
  if (!id) return { text: '이 목록에는 이슈가 ' + ids.length + '건 있어요.' }
  const row = await ctx.db.one<{
    id: string
    issueKey: string
    title: string | null
  }>(sql`SELECT i.id,i.issue_key AS "issueKey",${assistantIssueTitle} AS title
    FROM active_issues i LEFT JOIN issue_details d ON d.issue_id=i.id
    WHERE i.id=${id} AND i.project_id=${p} AND d.archived_at IS NULL`)
  if (!row) return { text: '그 이슈를 지금은 열 수 없어요. 보관함이나 휴지통을 확인해 주세요.' }
  return {
    text: row.issueKey + ' 이슈예요.',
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
    return { answer: { text: '이 보고서의 목록을 이어 볼 수 없어요. 조회할 조건을 다시 알려 주세요.' } }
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
      return { answer: { text: '이 목록의 마지막 이슈까지 확인했어요.' }, page: prior }
  }
  const query = request.name === 'briefing' ? request.args : prior!.query
  const offset = more && prior ? (changed ? 1 : prior.start + prior.ids.length) : undefined
  const page = await issueAgenda(ctx, a, p, query, offset)
  const { total, start, rows, label } = page
  if (!rows.length)
    return {
      answer: {
        text: total
          ? label + '는 총 ' + total + '건이에요. ' + start + '번부터는 결과가 없어요.'
          : label === '미완료 이슈'
            ? '이 프로젝트에 남은 이슈가 없어요.'
            : label + '가 없어요.'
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
  const headline = label + '가 ' + total + '건이에요.'
  if (form === 'count') return { answer: { text: headline }, facts: { label, total } }
  const details = rows.map(
    (r) =>
      r.key +
      ' · ' +
      compact(r.title, 70) +
      ' — ' +
      compact(r.state, 24) +
      (r.dueDate ? ' · ' + r.dueDate + ' 마감' : ' · 기한 미정')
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
        links: rows.length <= 3 ? links : [{ kind: 'section', section: 'issues', label: '이슈 보기' }]
      }
    }
  if (form !== 'report' && !changed && !partial && rows.length <= 3 && details.join('').length < 245)
    return { page: info, facts, answer: { text: details.join('\n'), links } }

  const summary =
    (changed ? '목록이 바뀌어 첫 항목부터 다시 확인했어요. ' : '') +
    label +
    (partial
      ? ' ' + total + '건 중 ' + start + '번부터 ' + end + '번까지 정리했어요.'
      : ' ' + total + '건을 정리했어요.') +
    (end < total ? ' “나머지도 보여 줘”로 이어 볼 수 있어요.' : '')
  const body = [
    '# ' + cell(label),
    '',
    summary,
    '',
    '| 이슈 | 제목 | 상태 | 마감일 | 우선순위 |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        '| ' +
        [
          cell(r.key),
          cell(r.title),
          cell(r.state),
          r.dueDate ?? '미정',
          priority.get(r.priority) ?? '미정'
        ].join(' | ') +
        ' |'
    ),
    '',
    '> 요청 당시의 목록이에요. 이슈 번호를 누르면 현재 내용을 확인할 수 있어요.'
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
