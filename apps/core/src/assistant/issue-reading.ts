import { isDeepStrictEqual } from 'node:util'
import { sql, type Query } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { lockProject } from '../desk/access.ts'
import { checkProject, visible } from '../work/common.ts'
import { scrub } from '../secrets.ts'
import { hidden } from './hidden.ts'
import { StaleReview } from './materials.ts'

// Scrub whole fields before clipping, including mentions, contact details and
// credential-bearing URLs. Never serialize an actor, message or issue object.
function excerpt(raw: string, limit: number) {
  const value = raw.normalize('NFKC').replace(/\p{Cf}/gu, '')
  if (/-----BEGIN [^-]*PRIVATE KEY-----/iu.test(value)) return hidden()
  return scrub(value)
    .replace(/\S+/gu, (word) => (word.includes('@') || word.includes('://') ? hidden() : word))
    .replace(
      /(?:비번|비밀번호|토큰|인증\s*(?:번호|코드)|패스워드|암호|パスワード|パスコード|暗証|認証(?:番号|コード|キー)|確認コード|トークン|秘密鍵|ワンタイム|密码|口令|验证码|校验码|动态码|令牌|密钥|私钥|(?:api|access|private)[ _-]?key|authorization|cookie|\btoken\b|\botp\b)\s*[:=]?\s*\S+/giu,
      hidden()
    )
    .replace(
      /(?:01\d[- ]?\d{3,4}[- ]?\d{4}|\d{3}[- ]?\d{3}|xox[baprs]-\S+|AKIA[A-Z0-9]{16})/gu,
      hidden()
    )
    .trim()
    .slice(0, limit)
}

// Resolve provenance without reading message bodies, copied issue fields or
// channel labels. A hidden/deleted origin must never look like a native issue.
async function origin(tx: Query, a: Actor, p: string, issueId: string) {
  const links = await tx.rows<{ id: string }>(sql`SELECT id FROM messages
      WHERE linked_issue_id=${issueId} LIMIT 2`)
  if (!links.length) return null
  if (links.length !== 1) throw new StaleReview()
  const { id } = links[0]
  // Follow message promotion's channel-before-project lock order.
  const room = await tx.one<{ id: string; kind: string; project_id: string | null }>(sql`
    SELECT c.id,c.kind,c.project_id FROM channels c JOIN messages m ON m.channel_id=c.id
    WHERE m.id=${id} AND ${visible(a)} AND c.archived_at IS NULL
    AND (c.project_id IS NULL OR c.project_id=${p})
    ${tx.dialect === 'pg' ? sql`FOR UPDATE OF c` : sql.empty()}`)
  if (!room) throw new StaleReview()
  const joinedAt =
    room.kind === 'public'
      ? null
      : (
          await tx.one<{ joined_at: string }>(sql`
    SELECT joined_at FROM channel_members WHERE channel_id=${room.id} AND user_id=${a.user.id}
    ${tx.dialect === 'pg' ? sql`FOR SHARE` : sql.empty()}`)
        )?.joined_at
  if (joinedAt === undefined) throw new StaleReview()
  const message = await tx.one<{
    root: string
    edited_at: string | null
    root_edit: string | null
    linked: string | null
  }>(sql`SELECT r.id AS root,m.edited_at,r.edited_at AS root_edit,m.linked_issue_id AS linked
    FROM messages m JOIN messages r ON r.channel_id=m.channel_id AND r.id=COALESCE(m.parent_message_id,m.id)
    WHERE m.channel_id=${room.id} AND m.id=${id} AND r.parent_message_id IS NULL
    AND m.deleted_at IS NULL AND r.deleted_at IS NULL
    AND (m.linked_issue_id IS NULL OR (m.edited_at IS NULL AND EXISTS (
      SELECT 1 FROM active_issues i LEFT JOIN issue_details d ON i.id=d.issue_id
      WHERE i.id=m.linked_issue_id AND i.project_id=${p} AND d.archived_at IS NULL)))`)
  if (!message || message.linked !== issueId) throw new StaleReview()
  return { ...room, joinedAt, messageId: id, ...message }
}

type Origin = Awaited<ReturnType<typeof origin>>

async function promotedBody(tx: Query, room: NonNullable<Origin>, p: string) {
  const row = await tx.one<{ body: string; title: string; description_md: string }>(sql`
    SELECT m.content_md AS body,i.title,i.description_md
    FROM messages m JOIN active_issues i ON i.id=m.linked_issue_id
    LEFT JOIN issue_details d ON d.issue_id=i.id
    WHERE m.id=${room.messageId} AND m.channel_id=${room.id} AND m.deleted_at IS NULL
    AND m.edited_at IS NULL AND i.id=${room.linked} AND i.project_id=${p} AND d.archived_at IS NULL
    ${tx.dialect === 'pg' ? sql`FOR SHARE OF i` : sql.empty()}`)
  if (!row) throw new StaleReview()
  if (room.kind === 'public') {
    // Match promoteMessage, including its Unicode-aware single-line case.
    const first = Array.from(row.body.split('\n')[0]).slice(0, 100).join('')
    if (row.title !== first || row.description_md !== (first === row.body ? '' : row.body))
      throw new StaleReview()
  }
  return row.body
}

async function scope(tx: Query, a: Actor, p: string, issueId: string) {
  const room = await origin(tx, a, p, issueId)
  await lockProject(tx, p)
  const share = tx.dialect === 'pg' ? sql`FOR SHARE` : sql.empty()
  const member = await tx.one(sql`SELECT role FROM workspace_members WHERE workspace_id=${a.workspaceId}
    AND user_id=${a.user.id} AND role<>'guest' ${share}`)
  if (!member || a.role === 'guest' || member.role !== a.role) return
  if (
    room &&
    !(await tx.one(sql`SELECT 1 FROM auth_sessions
    WHERE user_id=${a.user.id} AND device_id=${a.deviceId}
    AND expires_at>${new Date().toISOString()} ${share}`))
  )
    return
  await checkProject(tx, a, p)
  if (
    a.areaId &&
    a.areaId !== 'main' &&
    !(await tx.one(sql`SELECT id FROM project_areas
    WHERE project_id=${p} AND user_id=${a.user.id} AND id=${a.areaId} ${share}`))
  )
    return
  return { member, room, userId: a.user.id, deviceId: a.deviceId, areaId: a.areaId }
}

// A question about a single issue needs the selected description, not neighbouring messages. An
// issue that came from a conversation is read only while that message can still be read.
export async function issueReading(ctx: Context, a: Actor, p: string, id: string) {
  const expected = await ctx.db.transaction((tx) => scope(tx, a, p, id))
  if (!expected) throw new StaleReview()
  const excerptForRead = async () =>
    ctx.db.transaction(async (tx) => {
      const current = await scope(tx, a, p, id)
      if (!current || !isDeepStrictEqual(current, expected)) throw new StaleReview()
      if (current.room) return excerpt(await promotedBody(tx, current.room, p), 2200)
      return undefined
    })
  return { excerptForRead }
}
