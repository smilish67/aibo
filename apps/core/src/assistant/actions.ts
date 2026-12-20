import { isDeepStrictEqual } from 'node:util'
import { Label, type Issue, type SessionAnchor } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { type Context, type Actor, fail } from '../contract.ts'
import { localDay } from '../apps/clock.ts'
import { lockProject } from '../desk/access.ts'
import { createAnchor } from '../desk/tabs.ts'
import { changed, createIssue, issue } from '../work/issues.ts'
import { getChannel, list, now, visible } from '../work/common.ts'
import { states } from '../work/catalog.ts'
import { recordChanges, type Detailed } from '../work/plane-details.ts'
import { message } from '../work/messages.ts'
import { scrub } from './model.ts'
import { report, StaleReview } from './reports.ts'
import type { Answer } from './grounding.ts'

const create = /^(?:이슈|티켓)\s*(?:만들기|추가|등록|생성)\s*[:：]\s*([^\r\n]+)$/u
const move =
  /^([a-z][a-z0-9]{0,9}-[1-9]\d{0,8})(?:\s*이슈)?(?:을|를)?\s+(백로그|예정|진행\s*중|완료|취소)(?:(?:으?로)\s*(?:바꿔|옮겨|변경해)|\s*처리해)\s*(?:줘|주세요|줄래)?[.!]?$/iu
const take =
  /^([a-z][a-z0-9]{0,9}-[1-9]\d{0,8})(?:\s*(?:이슈|티켓))?(?:을|를|의)?\s+(?:검토(?:\s*작업)?(?:을|를)?\s*)?맡아\s*(?:줘|주세요|줄래)[.!?]?$/iu
const addressed = (text: string) =>
  text.trim().replace(/^(?:아이보|아마데우스|크리스)(?:야|아)?[,\s]+/u, '')
export const isIssueReview = (text: string) => take.test(addressed(text))
const groups = new Map([
  ['백로그', 'backlog'],
  ['예정', 'unstarted'],
  ['진행중', 'started'],
  ['완료', 'completed'],
  ['취소', 'cancelled']
])
export const issueLink = (row: Pick<Issue, 'id' | 'issueKey' | 'title'>) => ({
  kind: 'issue' as const,
  id: row.id,
  label: row.issueKey + ' · ' + row.title.slice(0, 200)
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
  await guard(ctx, a, p, 'issue.create', '이슈 만들기')
  const { row, added } = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const prior = await tx.one(sql`SELECT id FROM issues WHERE id=${id} AND project_id=${p}`)
    if (prior) {
      const row = await issue(tx, a, id)
      if (row.title !== title || row.reporterId !== a.user.id) fail(409, 'idempotency_conflict')
      return { row, added: false }
    }
    return { row: await createIssue(tx, a, p, { title }, id), added: true }
  })
  if (added) await changed(ctx, a, row)
  return {
    text: row.issueKey + ' · ' + row.title + (added ? ' 이슈를 만들었어요.' : ' 이슈가 이미 있어요.'),
    target: target(row),
    links: [issueLink(row)]
  }
}

async function moveIssue(
  ctx: Context,
  a: Actor,
  p: string,
  prev: Issue,
  group: string
): Promise<Answer> {
  await guard(ctx, a, p, 'issue.state', prev.issueKey + ' 상태 변경')
  const { row, name, updated } = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const row = await issue(tx, a, prev.id, true)
    if (row.projectId !== p) fail(404, 'unknown_issue')
    const state = (await states(tx, p)).find((s) => s.stateGroup === group) ?? fail(409, 'missing_state')
    if (row.stateId === state.id) return { row, name: state.name, updated: false }
    await tx.rows(
      sql`UPDATE issues SET state_id=${state.id},updated_at=${now()} WHERE id=${row.id} AND project_id=${p}`
    )
    const saved = await issue(tx, a, row.id)
    await recordChanges(tx, a, saved, row)
    return { row: saved, name: state.name, updated: true }
  })
  if (updated) await changed(ctx, a, row)
  return {
    text:
      row.issueKey +
      (updated
        ? ' 상태를 변경했어요. 지금은 “' + name + '”입니다.'
        : ' 상태는 이미 “' + name + '”입니다.'),
    target: target(row),
    links: [issueLink(row)]
  }
}

export async function actOnIssue(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  row: Detailed,
  instruction: string
) {
  const command = move.exec(instruction) ?? take.exec(instruction)
  if (!command || command[1].toUpperCase() !== row.issueKey) return
  return command[2]
    ? moveIssue(ctx, a, p, row, groups.get(command[2].replace(/\s/g, ''))!)
    : briefIssue(ctx, a, p, id, row)
}

const priority = { urgent: '긴급', high: '높음', medium: '보통', low: '낮음', none: '없음' }
const excerpt = (body: string, limit = 200) => {
  const chars = Array.from(scrub(body).replace(/\s+/gu, ' ').trim())
  return chars.slice(0, limit).join('') + (chars.length > limit ? '…' : '')
}
// Render issue fields as single-line evidence, never as Markdown links or headings.
const evidence = (value: string) => excerpt(value).replace(/([\\\x60*_[\]<>|~])/gu, '\\$1')

export async function resumeIssue(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  entry: SessionAnchor,
  sourceId: string
): Promise<Answer> {
  const original = await ctx.db.one(
    sql`SELECT id FROM active_issues WHERE id=${sourceId} AND project_id=${p}`
  )
  if (!original)
    return { anchorId: entry.id, text: '원래 이슈를 찾을 수 없어요. 검토할 이슈를 다시 골라 주세요.' }
  return briefIssue(ctx, a, p, id, await issue(ctx.db, a, sourceId), entry)
}

async function issueEvidence(db: Query, a: Actor, p: string, row: Detailed) {
  // Promotion can copy a public message into both issue fields. Even if the
  // channel later changes visibility, never copy either field into a receipt.
  const state = await db.one<{ name: string; state_group: string; promoted: number }>(
    sql`SELECT s.name,s.state_group,
      CASE WHEN EXISTS (SELECT 1 FROM messages WHERE linked_issue_id=i.id) THEN 1 ELSE 0 END AS promoted
      FROM active_issues i JOIN issue_states s ON s.id=i.state_id AND s.project_id=i.project_id
      WHERE i.id=${row.id} AND i.project_id=${p}`
  )
  if (!state) fail(404, 'unknown_issue')
  const today = localDay(new Date())
  const assignees = row.assigneeIds.length
    ? await db.rows<{ name: string }>(
        sql`SELECT u.name FROM users u JOIN workspace_members m ON m.user_id=u.id
          WHERE m.workspace_id=${a.workspaceId} AND u.id IN (${list(row.assigneeIds)}) ORDER BY u.name,u.id`
      )
    : []
  const comments = await db.rows<{ body: string; created_at: string }>(
    sql`SELECT body_md AS body,created_at FROM issue_comments WHERE issue_id=${row.id}
      ORDER BY created_at DESC,id DESC LIMIT 3`
  )
  const open = await db.rows<{
    id: string
    issueKey: string
    child: number
    name: string
    due_date: string | null
  }>(sql`SELECT i.id,i.issue_key AS "issueKey",s.name,i.due_date,
      CASE WHEN d.parent_id=${row.id} THEN 1 ELSE 0 END AS child
    FROM active_issues i JOIN issue_states s ON s.id=i.state_id AND s.project_id=i.project_id
    LEFT JOIN issue_details d ON d.issue_id=i.id
    WHERE i.project_id=${p} AND d.archived_at IS NULL AND s.state_group NOT IN ('completed','cancelled')
      AND (d.parent_id=${row.id} ${row.relatedIds.length ? sql`OR i.id IN (${list(row.relatedIds)})` : sql.empty()})
    ORDER BY child DESC,i.due_date ASC NULLS LAST,i.sequence_id LIMIT 5`)
  const { id, issueKey, title, descriptionMd, archivedAt, priority, dueDate, assigneeIds } = row
  return {
    id,
    issueKey,
    title,
    descriptionMd,
    archivedAt,
    priority,
    dueDate,
    assigneeIds,
    state,
    today,
    assignees,
    comments,
    open
  }
}

async function briefIssue(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  row: Detailed,
  current?: SessionAnchor
): Promise<Answer> {
  if (!current) await guard(ctx, a, p, 'anchor.create', row.issueKey + ' 검토 시작')
  const snapshot = await issueEvidence(ctx.db, a, p, row)
  const { state, today, assignees, comments, open } = snapshot
  const { state_group: group, promoted } = state
  const title = promoted ? '이슈 검토' : excerpt(row.title, 80)
  const description = promoted ? '' : evidence(row.descriptionMd)
  const recent = comments[0]
  const first = open[0]
  function nextStep() {
    if (row.archivedAt) return '보관한 이슈입니다. 후속 작업이 필요하면 원본에서 보관을 해제하세요.'
    if (group === 'cancelled')
      return '원본 이력에서 취소 시점을 확인하고 다시 진행할 이유가 있는지 검토하세요.'
    if (group === 'completed')
      return first
        ? row.issueKey +
            '는 완료됐지만 ' +
            first.issueKey +
            '는 열려 있습니다. 별도로 진행할 작업인지 확인하세요.'
        : '원본의 완료 이력과 요청 사항을 대조해 누락된 결과가 있는지 확인하세요.'
    if (first)
      return (
        first.issueKey +
        '의 남은 작업을 확인하고 ' +
        row.issueKey +
        '의 완료 조건에 포함되는지 댓글에 남기세요.'
      )
    if (!assignees.length) return row.issueKey + '의 담당자를 지정하고 첫 검토를 요청하세요.'
    if (row.dueDate && row.dueDate < today)
      return '마감일이 지났습니다. 담당자와 남은 작업을 확인하고 마감일을 다시 정하세요.'
    if (!promoted && !description && !recent)
      return '원본 이슈에 기대하는 결과와 완료 여부를 확인할 방법을 적어 주세요.'
    if (!row.dueDate) return '담당자와 첫 검토일을 정하고 원본 이슈에 마감일을 입력하세요.'
    return recent
      ? '최근 댓글을 요청 사항과 대조해 마감일까지 반영할 항목을 댓글로 남기세요.'
      : '담당자와 요청 사항을 검토하고 마감일까지 제출할 결과물을 댓글에 명시하세요.'
  }
  const related = open.slice(0, 4)
  const body = [
    '# ' + row.issueKey + ' 검토 보고서',
    '## 다음 단계',
    nextStep(),
    '## 이슈 현황 · ' + today,
    [
      '- ' + row.issueKey + ' · ' + evidence(title),
      '- 상태 · ' + evidence(state.name) + (row.archivedAt ? ' (보관됨)' : ''),
      '- 우선순위 · ' + priority[row.priority],
      '- 담당자 · ' + (assignees.map((u) => evidence(u.name)).join(', ') || '미지정'),
      '- 마감일 · ' + (row.dueDate ?? '미정'),
      '- 요청 사항 · ' + (promoted ? '원본 이슈에서 확인하세요.' : description || '설명 없음')
    ].join('\n'),
    '## 최근 댓글',
    comments.map((c) => '- ' + localDay(new Date(c.created_at)) + ' · ' + evidence(c.body)).join('\n') ||
      '아직 댓글이 없습니다.',
    '## 열린 하위·관련 이슈' + (open.length > related.length ? ' (상위 4건)' : ''),
    related
      .map(
        (r) =>
          '- ' +
          (r.child ? '하위' : '관련') +
          ' · ' +
          r.issueKey +
          ' · ' +
          evidence(r.name) +
          (r.due_date ? ' · 마감 ' + r.due_date : '')
      )
      .join('\n') || '열린 하위·관련 이슈가 없습니다.'
  ].join('\n\n')
  const entry =
    current ??
    (await createAnchor(
      ctx,
      a,
      p,
      {
        title: row.issueKey + ' · 이슈 검토',
        goalPrompt: row.issueKey + '의 요청 사항과 최근 논의를 검토하고 후속 작업을 정리합니다.'
      },
      id,
      { issueId: row.id }
    ))
  const result = await report(
    ctx,
    a,
    p,
    id,
    row.issueKey,
    body,
    [],
    'project',
    [
      issueLink({ ...row, title }),
      ...related.map((r) => issueLink({ ...r, title: r.child ? '하위 이슈' : '관련 이슈' }))
    ],
    entry.id,
    async (tx) => {
      // Re-read everything used by the receipt under the same project lock
      // as the insert. A comment or child may change without touching the parent.
      try {
        const fresh = await issue(tx, a, row.id, true)
        if (fresh.projectId !== p || !isDeepStrictEqual(snapshot, await issueEvidence(tx, a, p, fresh)))
          throw new StaleReview()
      } catch (error) {
        if ((error as { statusCode?: number })?.statusCode === 404) throw new StaleReview()
        throw error
      }
    }
  )
  const topic = recent && /^[\p{L} ]{3,24}(?= )/u.exec(excerpt(recent.body))?.[0]
  const finding = topic
    ? '최근 댓글(“' + topic + '…”)과'
    : first
      ? first.issueKey + '의 상태와'
      : '이슈 현황과'
  return {
    ...result,
    text:
      row.issueKey +
      (current ? '을 다시 확인하고 ' : ' 검토 세션을 열고 ') +
      finding +
      ' 다음 단계를 개인 보고서에 담았어요.',
    anchorId: entry.id
  }
}

// A channel message is a reference, never a tool invocation. Even a public
// channel can become private. Keep its contents out of the shared anchor,
// model context, transcripts and subsequent cached replies.
async function briefThread(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  sourceId: string
): Promise<Answer> {
  const m = await message(ctx.db, a, sourceId)
  const channel = await getChannel(ctx.db, a, m.channelId)
  if (channel.projectId && channel.projectId !== p) fail(404, 'unknown_thread')
  const root = m.parentMessageId ? await message(ctx.db, a, m.parentMessageId, m.channelId) : m
  const rows = await ctx.db.rows<{ linked: string | null; question: number; files: number }>(
    sql`SELECT m.linked_issue_id AS linked, CASE WHEN m.content_md LIKE '%?%' OR m.content_md LIKE '%？%' THEN 1 ELSE 0 END AS question,
      (SELECT CAST(COUNT(*) AS INTEGER) FROM attachments t WHERE t.message_id=m.id) AS files
      FROM messages m JOIN channels c ON c.id=m.channel_id WHERE ${visible(a)} AND m.channel_id=${channel.id}
      AND (m.id=${root.id} OR m.parent_message_id=${root.id}) AND m.deleted_at IS NULL ORDER BY m.created_at DESC,m.id DESC LIMIT 100`
  )
  if (!rows.length) fail(404, 'unknown_thread')
  const linked = [
    ...new Set(
      [m.linkedIssueId, root.linkedIssueId, ...rows.map((r) => r.linked)].filter((v): v is string => !!v)
    )
  ]
  const keys: string[] = []
  for (const key of linked.slice(0, 5)) {
    const found = await ctx.db.one<{ issue_key: string }>(
      sql`SELECT issue_key FROM active_issues WHERE project_id=${p} AND id=${key}`
    )
    if (found) keys.push(found.issue_key)
  }
  const count = rows.reduce((n, r) => n + Number(r.question), 0)
  const files = rows.reduce((n, r) => n + Number(r.files), 0)
  const detail = [
    (root.replyCount >= 100 ? '최근 ' : '') +
      '메시지 ' +
      rows.length +
      '개에서 질문 ' +
      count +
      '건과 첨부 ' +
      files +
      '건을 찾았어요.',
    keys.length
      ? '이 프로젝트에 연결된 이슈는 ' + keys.join(', ') + '입니다.'
      : '연결된 이슈가 없어요. 대화 메뉴에서 이슈로 만들 수 있어요.'
  ]
  if (channel.kind !== 'public') {
    return {
      text: detail.join('\n') + '\n비공개 대화라 프로젝트 보드에는 남기지 않았어요.',
      target: { tabId: 'channels', blockId: m.id }
    }
  }
  await guard(ctx, a, p, 'anchor.create', '스레드 후속 작업 정리')
  const entry = await createAnchor(
    ctx,
    a,
    p,
    { title: '스레드 후속 작업', goalPrompt: '채널에서 논의된 질문과 연결된 이슈를 검토합니다.' },
    id
  )
  return {
    text: '스레드 검토 세션을 열었어요.\n' + detail.join('\n'),
    anchorId: entry.id,
    target: { tabId: 'channels', blockId: m.id }
  }
}

export async function workAction(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  text: string
): Promise<Answer | undefined> {
  const source = /^스레드 위임: (\S+)$/u.exec(text)?.[1]
  if (source) return briefThread(ctx, a, p, id, z.uuid().parse(source))
  const title = create.exec(text)?.[1]
  if (title) return addIssue(ctx, a, p, id, Label.parse(title))
  const command = move.exec(text) ?? take.exec(addressed(text))
  const key = command?.[1].toUpperCase()
  if (!key) return
  const found = await ctx.db.one<{ id: string }>(
    sql`SELECT id FROM active_issues WHERE project_id=${p} AND issue_key=${key}`
  )
  if (!found) return { text: key + ' 이슈를 이 프로젝트에서 찾지 못했어요.' }
  const row = await issue(ctx.db, a, found.id)
  return actOnIssue(ctx, a, p, id, row, addressed(text))
}
