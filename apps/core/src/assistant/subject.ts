import type { AssistantSubject, AssistantLink, Channel } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, type Context, fail } from '../contract.ts'
import { getChannel, visible, announce } from '../work/common.ts'
import { checkGrant, writableChannel } from '../work/buzz.ts'
import { changed } from '../work/issues.ts'
import { message, promoteMessage } from '../work/messages.ts'
import { issueLink } from './actions.ts'
import { scrub } from './model.ts'
import type { Answer } from './grounding.ts'

type RoomRef = Extract<AssistantSubject, { joinedAt: string | null }>
const clip = (body: string, n: number) => {
  const clean = Array.from(scrub(body).replace(/\s+/gu, ' ').trim())
  return clean.slice(0, n).join('') + (clean.length > n ? '…' : '')
}
async function roomFor(db: Query, a: Actor, p: string, ref: RoomRef, roomId: string, lock = false) {
  const c = await getChannel(db, a, roomId, lock)
  if (c.projectId && c.projectId !== p) fail(404, 'channel_not_found')
  if ((c.kind === 'public') !== (ref.joinedAt === null)) fail(403, 'membership_changed')
  await checkGrant(db, a, c, ref.joinedAt ?? undefined)
  return c
}
/** Something handed over by its id alone, with the membership it is read under. */
export async function handedOver(
  db: Query,
  a: Actor,
  { kind, id }: { kind: 'issue' | 'thread'; id: string }
): Promise<AssistantSubject> {
  if (kind === 'issue') return { kind, id }
  const room =
    (await db.one<{ kind: string; joined: string | null }>(sql`SELECT c.kind,cm.joined_at AS joined
      FROM messages m JOIN channels c ON c.id=m.channel_id
      LEFT JOIN channel_members cm ON cm.channel_id=c.id AND cm.user_id=${a.user.id}
      WHERE m.id=${id} AND m.deleted_at IS NULL AND ${visible(a)}`)) ?? fail(404, 'message_not_found')
  return { kind, id, joinedAt: room.kind === 'public' ? null : room.joined }
}

async function fromThread(
  ctx: Context,
  a: Actor,
  p: string,
  ref: RoomRef,
  room: Channel
): Promise<Answer> {
  await ctx.security.guard(a, {
    tier: 1,
    action: 'issue.create',
    projectId: p,
    label: '대화에서 이슈 만들기'
  })
  const { row, created } = await ctx.db.transaction(async (tx) => {
    const c = await roomFor(tx, a, p, ref, room.id, true)
    await writableChannel(tx, c.id)
    const m = await message(tx, a, ref.id, c.id)
    return { row: await promoteMessage(tx, a, c, m, p), created: !m.linkedIssue }
  })
  if (created) {
    await announce(ctx, a, { type: 'channel:changed', channelId: room.id, messageId: ref.id })
    await changed(ctx, a, row)
  }
  return {
    text:
      row.issueKey +
      (created ? ' 이슈로 연결했어요.' : ' 이슈에 이미 연결돼 있어요.') +
      (room.kind === 'public' ? '' : ' 비공개 대화 내용은 옮기지 않았어요.'),
    links: [issueLink(row), { kind: 'thread', id: ref.id, label: '원래 대화' }],
    reveal: true
  }
}

export async function verifyDiscussion(ctx: Context, a: Actor, p: string, ref: RoomRef) {
  const check =
    ref.kind === 'thread'
      ? sql`EXISTS (
    SELECT 1 FROM messages m JOIN messages r ON r.id=COALESCE(m.parent_message_id,m.id) AND r.channel_id=m.channel_id
    WHERE m.id=${ref.id} AND m.channel_id=c.id AND m.deleted_at IS NULL AND r.deleted_at IS NULL)`
      : sql`c.id=${ref.id}`
  const grant =
    ref.joinedAt === null
      ? sql`c.kind='public'`
      : sql`c.kind<>'public' AND EXISTS (
    SELECT 1 FROM channel_members WHERE channel_id=c.id AND user_id=${a.user.id} AND joined_at=${ref.joinedAt})`
  if (
    !(await ctx.db.one(sql`SELECT 1 FROM channels c WHERE ${check} AND ${grant} AND ${visible(a)}
    AND c.archived_at IS NULL AND (c.project_id IS NULL OR c.project_id=${p})`))
  )
    fail(404, 'channel_not_found')
}

// This projection is only for a requested private answer. Public channel
// replies have a separate audience and never inherit permission from here.
export async function discussionEvidence(ctx: Context, a: Actor, p: string, ref: RoomRef) {
  const thread = ref.kind === 'thread' ? await message(ctx.db, a, ref.id) : undefined
  const room = await roomFor(ctx.db, a, p, ref, thread?.channelId ?? ref.id)
  const root = thread?.parentMessageId ?? thread?.id
  const rows = await ctx.db.rows<{ id: string; content: string }>(sql`
    SELECT m.id,m.content_md AS content FROM messages m JOIN channels c ON c.id=m.channel_id
    WHERE ${visible(a)} AND c.id=${room.id} AND c.archived_at IS NULL AND m.deleted_at IS NULL
      ${root ? sql`AND (m.id=${root} OR m.parent_message_id=${root})` : sql.empty()}
      AND (m.parent_message_id IS NULL OR EXISTS (
        SELECT 1 FROM messages r WHERE r.id=m.parent_message_id AND r.deleted_at IS NULL))
    ORDER BY ${root ? sql`CASE WHEN m.id=${root} THEN 0 ELSE 1 END,` : sql.empty()} m.created_at DESC,m.id DESC
    LIMIT 24`)
  if (root && rows[0]?.id !== root) fail(404, 'message_not_found')
  const ordered = root ? [rows[0], ...rows.slice(1).reverse()] : rows.reverse()
  return ordered.map((row) => scrub(row.content).slice(0, 900)).filter(Boolean)
}

// Only a reference validated as this actor can be followed. Free text from
// channels is not part of these aggregate counts or the promotion receipt.
export async function discussion(
  ctx: Context,
  a: Actor,
  p: string,
  ref: RoomRef,
  promoteThread: boolean
): Promise<Answer> {
  const thread = ref.kind === 'thread' ? await message(ctx.db, a, ref.id) : undefined
  const c = await roomFor(ctx.db, a, p, ref, thread?.channelId ?? ref.id)
  if (promoteThread)
    return thread
      ? fromThread(ctx, a, p, ref, c)
      : {
          text: '이슈로 옮길 메시지의 스레드를 열어 주세요. 거기서 바로 연결할게요.',
          links: [{ kind: 'channel', id: c.id, label: '채널로 돌아가기' }]
        }
  const root = thread?.parentMessageId ?? thread?.id
  const rows = await ctx.db.rows<{
    id: string
    root: string
    linked: string | null
    question: number
    files: number
  }>(sql`
    SELECT m.id, COALESCE(m.parent_message_id,m.id) AS root, m.linked_issue_id AS linked,
      CASE WHEN m.content_md LIKE '%?%' OR m.content_md LIKE '%？%' THEN 1 ELSE 0 END AS question,
      (SELECT CAST(COUNT(*) AS INTEGER) FROM attachments t WHERE t.message_id=m.id) AS files
    FROM messages m JOIN channels c ON c.id=m.channel_id
    WHERE ${visible(a)} AND c.id=${c.id} AND m.deleted_at IS NULL
      ${root ? sql`AND (m.id=${root} OR m.parent_message_id=${root})` : sql.empty()}
      AND (m.parent_message_id IS NULL OR EXISTS (SELECT 1 FROM messages r WHERE r.id=m.parent_message_id AND r.deleted_at IS NULL))
    ORDER BY m.created_at DESC,m.id DESC LIMIT 101`)
  const latest = rows.slice(0, 100)
  const links: AssistantLink[] = []
  const ids = new Set(latest.map((m) => m.linked).filter((v): v is string => !!v))
  for (const id of Array.from(ids).slice(0, 5)) {
    const found = await ctx.db.one<{ key: string }>(
      sql`SELECT issue_key AS key FROM active_issues WHERE id=${id} AND project_id=${p}`
    )
    if (found) links.push({ kind: 'issue', id, label: found.key })
  }
  const questions = latest.filter((m) => !!m.question)
  const files = latest.reduce((sum, m) => sum + Number(m.files), 0)
  const locations = new Set(questions.map((m) => m.root))
  let index = 0
  for (const id of [...locations].slice(0, 3))
    links.push({
      kind: 'thread',
      id,
      label: locations.size === 1 ? '질문이 있는 대화' : '질문이 있는 대화 ' + ++index
    })
  if (!links.length)
    links.push(
      root
        ? { kind: 'thread', id: root, label: '원래 대화' }
        : { kind: 'channel', id: c.id, label: '채널 보기' }
    )
  return {
    text: !latest.length
      ? '아직 메시지가 없어요.'
      : (rows.length > 100 ? '최근 ' : '') +
        '메시지 ' +
        latest.length +
        '개에서 질문 ' +
        questions.length +
        '개와 첨부 ' +
        files +
        '개를 확인했어요.' +
        (ids.size ? ' 연결된 이슈는 ' + ids.size + '건이에요.' : '') +
        ' 대화 본문은 따로 복사하지 않고 원문을 연결했어요.',
    links
  }
}
