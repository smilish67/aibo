import { Label, type Issue } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { type Context, type Actor, fail } from '../contract.ts'
import { lockProject } from '../desk/access.ts'
import { createAnchor } from '../desk/tabs.ts'
import { changed, createIssue, issue } from '../work/issues.ts'
import { getChannel, now, visible } from '../work/common.ts'
import { states } from '../work/catalog.ts'
import { recordChanges } from '../work/plane-details.ts'
import { message } from '../work/messages.ts'
import { scrub } from './model.ts'
import type { Answer } from './grounding.ts'

const create = /^(?:이슈|티켓)\s*(?:만들기|추가|등록|생성)\s*[:：]\s*([^\r\n]+)$/u
const move =
  /^([a-z][a-z0-9]{0,9}-[1-9]\d{0,8})(?:\s*이슈)?(?:을|를)?\s+(백로그|예정|진행\s*중|완료|취소)(?:(?:으?로)\s*(?:바꿔|옮겨|변경해)|\s*처리해)\s*(?:줘|주세요|줄래)?[.!]?$/iu
const take =
  /^([a-z][a-z0-9]{0,9}-[1-9]\d{0,8})(?:\s*이슈)?(?:을|를)?\s+맡아\s*(?:줘|주세요|줄래)[.!?]?$/iu
const groups = new Map([
  ['백로그', 'backlog'],
  ['예정', 'unstarted'],
  ['진행중', 'started'],
  ['완료', 'completed'],
  ['취소', 'cancelled']
])
export const issueLink = (row: Issue) => ({
  kind: 'issue' as const,
  id: row.id,
  label: row.issueKey + ' · ' + row.title.slice(0, 200)
})
const target = (row: Issue) => ({ tabId: 'issues', blockId: row.id })
const excerpt = (body: string) =>
  Array.from(scrub(body.replace(/\s+/g, ' ').trim()))
    .slice(0, 200)
    .join('')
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
  row: Issue,
  instruction: string
) {
  const command = move.exec(instruction) ?? take.exec(instruction)
  if (!command || command[1].toUpperCase() !== row.issueKey) return
  return command[2]
    ? moveIssue(ctx, a, p, row, groups.get(command[2].replace(/\s/g, ''))!)
    : briefIssue(ctx, a, p, id, row)
}

async function briefIssue(ctx: Context, a: Actor, p: string, id: string, row: Issue): Promise<Answer> {
  await guard(ctx, a, p, 'anchor.create', row.issueKey + ' 검토 시작')
  const state = await ctx.db.one<{ name: string }>(
    sql`SELECT name FROM issue_states WHERE id=${row.stateId} AND project_id=${p}`
  )
  const recent = await ctx.db.one<{ body: string }>(
    sql`SELECT body_md AS body FROM issue_comments WHERE issue_id=${row.id} ORDER BY created_at DESC,id DESC LIMIT 1`
  )
  const title = row.issueKey + ' · ' + excerpt(row.title).slice(0, 80)
  const entry = await createAnchor(
    ctx,
    a,
    p,
    { title, goalPrompt: row.issueKey + '의 요청 사항과 최근 논의를 검토하고 후속 작업을 정리합니다.' },
    id
  )
  const lines = [
    row.issueKey +
      ' 검토 세션을 열었어요. 현재 ' +
      (state?.name ?? '상태 미정') +
      (row.dueDate ? ', 마감은 ' + row.dueDate : '') +
      '입니다.',
    '요청 사항 — ' + excerpt(row.descriptionMd || row.title),
    recent ? '최근 의견 — ' + excerpt(recent.body) : '',
    !row.descriptionMd && !recent
      ? '어떤 결과가 나오면 완료로 볼까요?'
      : !row.assigneeId
        ? '담당자가 비어 있어요. 누구에게 배정할까요?'
        : !row.dueDate
          ? '마감일을 정해 두면 일정에 맞춰 진행하기 좋아요.'
          : '요청 사항과 최근 의견에서 먼저 처리할 부분을 알려 주세요.'
  ]
  return {
    text: lines.filter(Boolean).join('\n'),
    anchorId: entry.id,
    target: { tabId: 'board', blockId: entry.id }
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
  const command = move.exec(text) ?? take.exec(text)
  const key = command?.[1].toUpperCase()
  if (!key) return
  const found = await ctx.db.one<{ id: string }>(
    sql`SELECT id FROM active_issues WHERE project_id=${p} AND issue_key=${key}`
  )
  if (!found) return { text: key + ' 이슈를 이 프로젝트에서 찾지 못했어요.' }
  const row = await issue(ctx.db, a, found.id)
  return actOnIssue(ctx, a, p, id, row, text)
}
