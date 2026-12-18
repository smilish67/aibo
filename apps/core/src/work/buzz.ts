import { createHmac } from 'node:crypto'
import { Id, type Channel } from '@aibo/protocol'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { actor, base, channelFields, visible } from './common.ts'

// Security assigns a fresh random device ID on each login. Separate the
// non-authorizing login assertion from the per-grant recovery key. Neither
// value is a session token or accepted in lieu of the HttpOnly cookie.
function loginTag(a: Actor) {
  return createHmac('sha256', a.deviceId).update('aibo.buzz.login.v1').digest('hex')
}
function recoveryKey(a: Actor, room: Record<string, unknown>) {
  const grant = [
    a.user.id,
    a.workspaceId,
    a.role === 'guest',
    room.id,
    room.projectId,
    room.kind === 'public' ? null : room.joinedAt
  ]
  return createHmac('sha256', a.deviceId)
    .update('aibo.buzz.outbox.v1' + JSON.stringify(grant))
    .digest('base64')
}

// An older tab may still hold a draft after another tab changed the login.
// This assertion can only narrow the authenticated session's authority.
export async function checkViewer(db: Query, req: FastifyRequest, a: Actor, room: Channel) {
  const login = req.headers['x-aibo-login']
  if (login !== undefined && login !== loginTag(a)) fail(403, 'login_changed')
  const expected = req.headers['x-aibo-viewer']
  if (expected !== undefined && expected !== a.user.id) fail(403, 'viewer_changed')
  // A delayed request from a previous private membership must not land
  // after the same person has been removed and subsequently re-invited.
  await checkGrant(db, a, room, req.headers['x-aibo-joined'])
}
export async function checkGrant(db: Query, a: Actor, room: Channel, joined?: string | string[]) {
  if (
    joined !== undefined &&
    room.kind !== 'public' &&
    (typeof joined !== 'string' ||
      !(await db.one(sql`SELECT 1 FROM channel_members
        WHERE channel_id=${room.id} AND user_id=${a.user.id} AND joined_at=${joined}`)))
  )
    fail(403, 'membership_changed')
}

export async function channelState(db: Query, id: string) {
  return (
    (await db.one<{ archived_at: string | null; is_solo: number }>(
      sql`SELECT archived_at,is_solo FROM channels WHERE id=${id}`
    )) ?? fail(404, 'channel_not_found')
  )
}

// Called after taking the channel write lock. Reads, cursor updates and removals
// of members remain possible in an archived room.
export async function writableChannel(db: Query, id: string) {
  const state = await channelState(db, id)
  if (state.archived_at) fail(409, 'channel_archived')
  return state
}

// Start a newly invited reader at the end of the previous private history.
// Public readers may already have a cursor even before explicitly joining.
export async function invite(db: Query, room: Channel, userId: string) {
  const added =
    await db.one(sql`INSERT INTO channel_members(channel_id,user_id) VALUES(${room.id},${userId})
    ON CONFLICT DO NOTHING RETURNING user_id`)
  if (added && room.kind === 'private') {
    await db.rows(sql`INSERT INTO read_cursors(user_id,channel_id,last_read_message_id,unread_count)
      SELECT ${userId},${room.id},id,0 FROM messages WHERE channel_id=${room.id} AND deleted_at IS NULL
      ORDER BY created_at DESC LIMIT 1 ON CONFLICT DO NOTHING`)
  }
}

export async function rooms(db: Query, a: Actor, projectId?: string, channelId?: string) {
  const rows = await db.rows(sql`SELECT ${channelFields},
    cm.joined_at AS "joinedAt",c.archived_at AS "archivedAt",c.is_solo AS "isSolo",cm.notify_level AS "notifyLevel",
    coalesce(r.unread_count,0) AS "unreadCount",r.last_read_message_id AS "lastReadMessageId",
    last_read.created_at AS "lastReadAt",
    (SELECT max(m.created_at) FROM messages m WHERE m.channel_id=c.id AND m.deleted_at IS NULL) AS "latestAt",
    (SELECT m.id FROM messages m WHERE m.channel_id=c.id AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 1) AS "latestId",
    (SELECT CAST(count(*) AS INTEGER) FROM channel_members members JOIN workspace_members wm
      ON wm.workspace_id=c.workspace_id AND wm.user_id=members.user_id WHERE members.channel_id=c.id) AS "memberCount"
    FROM channels c LEFT JOIN read_cursors r ON r.channel_id=c.id AND r.user_id=${a.user.id}
    LEFT JOIN messages last_read ON last_read.id=r.last_read_message_id
    LEFT JOIN channel_members cm ON cm.channel_id=c.id AND cm.user_id=${a.user.id}
    WHERE ${visible(a)} ${projectId ? sql`AND c.project_id=${projectId}` : sql.empty()}
    ${channelId ? sql`AND c.id=${channelId}` : sql.empty()}
    ORDER BY c.kind,c.name,c.id`)
  const viewerSession = loginTag(a)
  return rows.map((r) => ({
    ...r,
    viewerId: a.user.id,
    viewerSession,
    recoveryKey: recoveryKey(a, r),
    viewerGuest: a.role === 'guest',
    isSolo: !!r.isSolo,
    canWrite: a.role !== 'guest' && !r.archivedAt
  }))
}

// Apply the same token boundaries as the composer and notifications before
// LIMIT/OFFSET. A prefix or an email address must not crowd out real mentions.
const whitespace = ' \t\n\r\v\f\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'
export function mentioned(db: Query, name: string) {
  const left = '[' + whitespace + ']@'
  const right = '[' + whitespace + ',.!?，。]'
  if (db.dialect === 'pg') {
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return sql`(' ' || m.content_md || ' ') ~ ${left + literal + right}`
  }
  const literal = name.replace(/[?*\[]/g, (ch) => '[' + ch + ']')
  return sql`(' ' || m.content_md || ' ') GLOB ${'*' + left + literal + right + '*'}`
}

const like = (text: string) => '%' + text.replace(/[!%_]/g, '!$&') + '%'

// Scope both sides of the union before filtering or limiting. Only include
// reactions to the viewer's own messages. No event bodies go into a second store.
export function activity(ctx: Context) {
  const { app, db } = ctx
  app.get(base + '/channel-activity', async (req) => {
    const filter = z
      .object({
        projectId: Id.optional(),
        channelId: Id.optional(),
        kind: z.enum(['all', 'threads', 'mentions', 'dms', 'reactions', 'search']).default('all'),
        sender: z.enum(['everyone', 'humans', 'agents']).default('everyone'),
        q: z.string().trim().max(200).optional(),
        unread: z.literal('true').optional(),
        offset: z.coerce.number().int().min(0).max(1000000).default(0)
      })
      .parse(req.query)
    const a = await actor(ctx, req, filter.projectId)
    const scope = sql`${visible(a)} AND m.deleted_at IS NULL
     ${filter.projectId ? sql`AND c.project_id=${filter.projectId}` : sql.empty()}
     ${filter.channelId ? sql`AND c.id=${filter.channelId}` : sql.empty()}`
    const search = filter.kind === 'search'
    const where = sql`${scope}
     ${search ? sql`AND lower(m.content_md) LIKE lower(${like(filter.q ?? '')}) ESCAPE '!'` : sql`AND m.author_id<>${a.user.id}`}
     ${filter.kind === 'threads' ? sql`AND m.parent_message_id IS NOT NULL` : sql.empty()}
     ${filter.kind === 'mentions' ? sql`AND ${mentioned(db, a.user.name)}` : sql.empty()}
     ${filter.kind === 'dms' ? sql`AND c.kind IN ('dm','group_dm')` : sql.empty()}
     ${filter.sender !== 'everyone' ? sql`AND m.author_type=${filter.sender === 'agents' ? 'aibo' : 'user'}` : sql.empty()}`
    const columns = sql`m.id,m.parent_message_id AS "parentMessageId",c.id AS "channelId",substr(m.content_md,1,300) AS summary`
    const parts = []
    if (filter.kind !== 'reactions')
      parts.push(sql`SELECT ${columns},m.author_id AS "authorId",m.created_at AS "createdAt",NULL AS emoji,
      CASE WHEN m.author_id<>${a.user.id} AND r.unread_count>0 AND (l.created_at IS NULL OR m.created_at>l.created_at) THEN 1 ELSE 0 END AS unread
      FROM messages m JOIN channels c ON c.id=m.channel_id
      LEFT JOIN read_cursors r ON r.channel_id=c.id AND r.user_id=${a.user.id}
      LEFT JOIN messages l ON l.id=r.last_read_message_id WHERE ${where}`)
    if (
      (filter.kind === 'all' || filter.kind === 'reactions') &&
      !filter.unread &&
      filter.sender !== 'agents'
    )
      parts.push(sql`SELECT ${columns},x.user_id AS "authorId",x.created_at AS "createdAt",x.emoji,0 AS unread
        FROM message_reactions x JOIN messages m ON m.id=x.message_id JOIN channels c ON c.id=m.channel_id
        WHERE ${scope} AND m.author_id=${a.user.id} AND x.user_id<>${a.user.id}`)
    if (!parts.length) return []
    // Resolve an unread thread's entry point before the reader opens it. A
    // sender filter or the activity page boundary may exclude the first reply.
    const order = sql`ORDER BY "createdAt" DESC,id,"authorId",emoji`
    return db.rows(sql`WITH page AS (SELECT * FROM (${sql.join(parts, sql` UNION ALL `)}) events
      ${filter.unread ? sql`WHERE unread=1` : sql.empty()}
      ${order} LIMIT 60 OFFSET ${filter.offset})
      SELECT page.*, CASE WHEN unread=1 AND "parentMessageId" IS NOT NULL THEN (
        SELECT child.id FROM messages child
        LEFT JOIN read_cursors cur ON cur.channel_id=child.channel_id AND cur.user_id=${a.user.id}
        LEFT JOIN messages seen ON seen.id=cur.last_read_message_id
        WHERE child.channel_id=page."channelId" AND child.parent_message_id=page."parentMessageId"
        AND child.deleted_at IS NULL AND child.author_id<>${a.user.id}
        AND (seen.created_at IS NULL OR child.created_at>seen.created_at)
        ORDER BY child.created_at,child.id LIMIT 1
      ) END AS "firstUnreadReplyId" FROM page ${order}`)
  })
}
