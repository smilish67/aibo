import { randomUUID } from 'node:crypto'
import { Id, type Message as WireMessage, type Channel } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, type Context, fail } from '../contract.ts'
import {
  actor,
  announce,
  base,
  bodyText,
  channel,
  checkProject,
  checkMembers,
  existing,
  getChannel,
  list,
  now,
  params,
  visible
} from './common.ts'
import { writableChannel, invite, checkViewer, checkGrant, mentioned } from './buzz.ts'
import { installIssueLinks, issueLinks } from './buzz-links.ts'
import { claimFiles } from './attachments.ts'
import { calls, withCalls } from './calls.ts'
import { changed, createIssue, issue } from './issues.ts'
import { withNames } from './names.ts'

type Message = WireMessage & { replyCount: number; replyToId: string | null; sharedToChannel: number }
const fields = sql`m.id,m.reply_to_id AS "replyToId",m.shared_to_channel AS "sharedToChannel",m.channel_id AS "channelId",m.parent_message_id AS "parentMessageId",m.author_id AS "authorId",m.author_type AS "authorType",m.content_md AS "contentMd",m.is_pinned AS "isPinned",m.linked_issue_id AS "linkedIssueId",m.created_at AS "createdAt",m.client_msg_id AS "clientMsgId",m.edited_at AS "editedAt",m.deleted_at AS "deletedAt",
 (SELECT CAST(count(*) AS INTEGER) FROM messages r WHERE r.parent_message_id=m.id AND r.channel_id=m.channel_id AND r.deleted_at IS NULL) AS "replyCount"`
type Reaction = { messageId: string; userId: string; emoji: string }
type FileRow = { messageId: string; id: string; filename: string; mimeType: string; sizeBytes: number }
async function enrich(db: Query, a: Actor, rows: Message[]) {
  if (!rows.length) return []
  const ids = list(rows.map((m) => m.id))
  const linked = rows.filter((m) => m.linkedIssueId).map((m) => m.id)
  const links = new Map(
    (await issueLinks(db, a, rows[0].channelId, linked)).map((link) => [link.messageId, link])
  )
  const reactions = await db.rows<Reaction>(
    sql`SELECT message_id AS "messageId",user_id AS "userId",emoji FROM message_reactions WHERE message_id IN (${ids}) ORDER BY created_at,user_id`
  )
  const files = await db.rows<FileRow>(
    sql`SELECT message_id AS "messageId",id,filename,mime_type AS "mimeType",CAST(size_bytes AS INTEGER) AS "sizeBytes" FROM attachments WHERE message_id IN (${ids}) ORDER BY created_at,id`
  )
  const replies = rows.some((m) => m.replyCount)
    ? await db.rows<{ root: string; author: string; at: string }>(sql`
    SELECT parent_message_id AS root,author_id AS author,max(created_at) AS at FROM messages
    WHERE parent_message_id IN (${ids}) AND deleted_at IS NULL
    GROUP BY parent_message_id,author_id ORDER BY at DESC`)
    : []
  const quotes = rows.some((m) => m.replyToId)
    ? await db.rows<{ id: string; authorId: string; excerpt: string }>(sql`
    SELECT m.id,q.author_id AS "authorId",substr(q.content_md,1,160) AS excerpt
    FROM messages m JOIN messages q ON q.id=m.reply_to_id AND q.channel_id=m.channel_id
    AND q.parent_message_id=m.parent_message_id WHERE m.id IN (${ids}) AND q.deleted_at IS NULL`)
    : []
  return rows.map((m) => ({
    ...m,
    linkedIssueId: links.get(m.id)?.linkedIssueId ?? null,
    linkedIssue: m.linkedIssueId
      ? (links.get(m.id)?.linkedIssue ?? { status: 'unavailable' as const })
      : undefined,
    sharedToChannel: !!m.sharedToChannel,
    quote: quotes.find((q) => q.id === m.id),
    participants: replies.filter((r) => r.root === m.id).slice(0, 5),
    isPinned: !!m.isPinned,
    reactions: reactions.filter((r) => r.messageId === m.id),
    attachments: files.filter((f) => f.messageId === m.id)
  }))
}
export async function message(db: Query, a: Actor, id: string, channelId?: string) {
  const row = await existing<Message>(
    db,
    sql`SELECT ${fields} FROM messages m JOIN channels c ON c.id=m.channel_id
 WHERE ${visible(a)} AND m.id=${id} AND m.deleted_at IS NULL ${channelId ? sql`AND c.id=${channelId}` : sql.empty()}`
  )
  return (await enrich(db, a, [row]))[0]
}
export type Seen = Awaited<ReturnType<typeof message>>
/** Everybody in the room gets a new message as they would find it there. */
export async function announceMessage(ctx: Context, a: Actor, row: Seen) {
  const [message] = await withNames(ctx.db, a, [row])
  await announce(ctx, a, { type: 'channel:message', channelId: row.channelId, message })
}
const sendInput = z
  .strictObject({
    forwardFrom: z
      .strictObject({
        channelId: Id,
        messageId: Id,
        joinedAt: z.string().max(64).nullish()
      })
      .optional(),
    clientMsgId: Id.optional(),
    client_msg_id: Id.optional(),
    parentMessageId: Id.nullish(),
    replyToId: Id.nullish(),
    sharedToChannel: z.boolean().optional(),
    inviteIds: z.array(Id).max(32).optional(),
    contentMd: bodyText,
    attachmentIds: z.array(Id).max(8).default([]),
    projectId: Id.optional()
  })
  .refine((d) => !d.clientMsgId || !d.client_msg_id || d.clientMsgId === d.client_msg_id)
export const assistantMention = /(?:^|\s)@(?:아이보|aibo|아마데우스|amadeus)(?=$|[\s,.!?，。])/iu

// Writers serialize on the channel row (SQLite uses BEGIN IMMEDIATE). Advance the
// timestamp even within the same millisecond so a late insert never precedes a read.
async function send(
  tx: Query,
  a: Actor,
  c: Channel,
  d: z.infer<typeof sendInput>,
  assistant?: { messageId?: string }
) {
  const clientId = d.clientMsgId ?? d.client_msg_id ?? randomUUID()
  const sender = assistant ? 'aibo' : a.user.id
  const prior = await tx.one<{ id: string }>(
    sql`SELECT id FROM messages WHERE channel_id=${c.id} AND author_id=${sender} AND client_msg_id=${clientId}`
  )
  if (prior) {
    const row = await message(tx, a, prior.id, c.id)
    if (
      (assistant?.messageId && row.id !== assistant.messageId) ||
      row.contentMd !== d.contentMd ||
      row.replyToId !== (d.replyToId ?? null) ||
      row.sharedToChannel !== !!d.sharedToChannel ||
      row.parentMessageId !== (d.parentMessageId ?? null) ||
      row.attachments
        .map((f) => f.id)
        .sort()
        .join() !== [...d.attachmentIds].sort().join()
    )
      fail(409, 'idempotency_conflict')
    return { row, inserted: false }
  }
  await writableChannel(tx, c.id)
  if (d.replyToId) {
    const target = await message(tx, a, d.replyToId, c.id)
    if (!d.parentMessageId || target.parentMessageId !== d.parentMessageId)
      fail(400, 'invalid_reply_target')
  }
  if (d.sharedToChannel && (!d.parentMessageId || d.replyToId || c.kind.endsWith('dm')))
    fail(400, 'invalid_broadcast')
  if (d.inviteIds?.length) {
    if (c.createdBy !== a.user.id || c.kind.endsWith('dm')) fail(403, 'forbidden')
    await checkMembers(tx, a, d.inviteIds)
    for (const user of new Set(d.inviteIds)) await invite(tx, c, user)
  }
  if (d.parentMessageId) {
    const root = await message(tx, a, d.parentMessageId, c.id)
    if (root.parentMessageId) fail(400, 'nested_reply')
  }
  const latest = await tx.one<{ stamp: string }>(
    sql`SELECT max(created_at) AS stamp FROM messages WHERE channel_id=${c.id}`
  )
  const stamp = new Date(
    Math.max(Date.now(), latest?.stamp ? Date.parse(latest.stamp) + 1 : 0)
  ).toISOString()
  const id = assistant?.messageId ?? randomUUID()
  await tx.rows(sql`INSERT INTO messages(id,channel_id,parent_message_id,author_id,author_type,client_msg_id,content_md,created_at,reply_to_id,shared_to_channel)
 VALUES(${id},${c.id},${d.parentMessageId ?? null},${sender},${assistant ? 'aibo' : 'user'},${clientId},${d.contentMd},${stamp},${d.replyToId ?? null},${Number(!!d.sharedToChannel)})`)
  await claimFiles(tx, a, c.id, id, d.attachmentIds)
  await tx.rows(sql`INSERT INTO read_cursors(user_id,channel_id,unread_count)
 SELECT w.user_id,${c.id},1 FROM workspace_members w WHERE w.workspace_id=${a.workspaceId} AND w.user_id<>${sender}
 AND (${c.kind}='public' OR EXISTS(SELECT 1 FROM channel_members cm WHERE cm.channel_id=${c.id} AND cm.user_id=w.user_id))
 ON CONFLICT(user_id,channel_id) DO UPDATE SET unread_count=read_cursors.unread_count+1,updated_at=${now()}`)
  return { row: await message(tx, a, id, c.id), inserted: true }
}
// Internal only. Caller owns the channel lock and checks the actor's grant.
// Use Buzz persistence and counters without running the user mention dispatcher.
export function sendAssistantMessage(
  tx: Query,
  a: Actor,
  c: Channel,
  input: {
    clientMsgId: string
    contentMd: string
    parentMessageId?: string
    /** The one line in the thread that is answered. */
    replyToId?: string
    attachmentIds?: string[]
  },
  messageId?: string
) {
  return send(
    tx,
    a,
    c,
    { ...input, contentMd: bodyText.parse(input.contentMd), attachmentIds: input.attachmentIds ?? [] },
    { messageId }
  )
}
async function remove(tx: Query, row: Awaited<ReturnType<typeof message>>) {
  if (row.replyCount) fail(409, 'thread_has_replies')
  await tx.rows(sql`UPDATE messages SET deleted_at=${now()} WHERE id=${row.id}`)
  await tx.rows(
    sql`UPDATE read_cursors SET unread_count=unread_count-1 WHERE channel_id=${row.channelId} AND user_id<>${row.authorId} AND unread_count>0 AND (last_read_message_id IS NULL OR (SELECT created_at FROM messages WHERE id=last_read_message_id)<${row.createdAt})`
  )
  return { id: row.id, parent: row.parentMessageId }
}
/** Takes back what Aibo sent, as long as nobody has answered it. The caller knows it sent it. */
export async function unsend(ctx: Context, a: Actor, id: string) {
  const { channelId, parent } = await ctx.db.transaction(async (tx) => {
    const { channelId } = await message(tx, a, id)
    await getChannel(tx, a, channelId, true)
    await writableChannel(tx, channelId)
    const row = await message(tx, a, id, channelId)
    if (row.authorType !== 'aibo') fail(403, 'not_author')
    return { channelId, ...(await remove(tx, row)) }
  })
  await announce(ctx, a, { type: 'channel:changed', channelId, messageId: id })
  if (parent) await announce(ctx, a, { type: 'channel:changed', channelId, messageId: parent })
}
export async function replyToMention(
  ctx: Context,
  actor: Actor,
  /** The message as it was when Aibo was called. */
  source: WireMessage,
  projectId: string,
  answer: string
) {
  const { row, inserted } = await ctx.db.transaction(async (tx) => {
    // Post under the same channel lock used by edits, removals and invitations.
    // Never answer a changed or withdrawn request.
    const c = await getChannel(tx, actor, source.channelId, true)
    if (c.projectId && c.projectId !== projectId) fail(400, 'project_mismatch')
    if (projectId) await checkProject(tx, actor, projectId)
    const parent = await message(tx, actor, source.id, c.id)
    if (
      parent.authorId !== actor.user.id ||
      parent.authorType !== 'user' ||
      parent.contentMd !== source.contentMd
    )
      fail(403, 'invalid_mention')
    if (
      !(await tx.one(sql`SELECT 1 FROM workspace_members w
      WHERE w.workspace_id=${actor.workspaceId} AND w.user_id=${actor.user.id} AND w.role<>'guest'
      AND (${c.kind}='public' OR EXISTS(SELECT 1 FROM channel_members cm
        WHERE cm.channel_id=${c.id} AND cm.user_id=w.user_id AND cm.joined_at<=${parent.createdAt}))
      ${tx.dialect === 'pg' ? sql`FOR SHARE` : sql.empty()}`))
    )
      fail(403, 'membership_changed')
    return sendAssistantMessage(tx, actor, c, {
      contentMd: answer,
      clientMsgId: source.id,
      parentMessageId: parent.parentMessageId ?? parent.id
    })
  })
  if (inserted) await announceMessage(ctx, actor, row)
  return row
}
const cursorFields = sql`last_read_message_id AS "lastReadMessageId",unread_count AS "unreadCount"`
async function read(tx: Query, a: Actor, c: Channel, id: string) {
  const m = await message(tx, a, id, c.id)
  const prev = await tx.one<{ id: string; created_at: string }>(
    sql`SELECT m.id,m.created_at FROM read_cursors r JOIN messages m ON m.id=r.last_read_message_id WHERE r.user_id=${a.user.id} AND r.channel_id=${c.id}`
  )
  const last = prev && prev.created_at >= m.createdAt ? prev : { id, created_at: m.createdAt }
  return tx.one(sql`INSERT INTO read_cursors(user_id,channel_id,last_read_message_id,unread_count)
 VALUES(${a.user.id},${c.id},${last.id},(SELECT count(*) FROM messages WHERE channel_id=${c.id} AND author_id<>${a.user.id} AND deleted_at IS NULL AND created_at>${last.created_at}))
 ON CONFLICT(user_id,channel_id) DO UPDATE SET last_read_message_id=excluded.last_read_message_id,unread_count=excluded.unread_count,updated_at=${now()} RETURNING ${cursorFields}`)
}
// Both direct promotion and a spoken request use the same transactional link.
// The caller has locked the channel, rechecked its grant and loaded this message.
export async function promoteMessage(
  tx: Query,
  a: Actor,
  c: Channel,
  row: Awaited<ReturnType<typeof message>>,
  projectId?: string
) {
  const id = row.id
  if (row.linkedIssue) {
    if (row.linkedIssue.status === 'trashed') fail(409, 'linked_issue_trashed')
    if (row.linkedIssue.status !== 'active' || !row.linkedIssueId) fail(404, 'not_found')
    if (projectId && projectId !== row.linkedIssue.projectId) fail(400, 'project_mismatch')
    // Serialize with a simultaneous move to Trash, independently of
    // which version of the shared issue reader is installed.
    if (
      !(await tx.one(sql`SELECT 1 FROM issues WHERE id=${row.linkedIssueId}
        AND project_id=${row.linkedIssue.projectId} AND trash_id IS NULL
        ${tx.dialect === 'pg' ? sql`FOR UPDATE` : sql.empty()}`))
    )
      fail(409, 'linked_issue_unavailable')
    return { ...(await issue(tx, a, row.linkedIssueId)), linkedIssue: row.linkedIssue }
  }
  const p = c.projectId ?? projectId ?? fail(400, 'project_required')
  if (projectId && projectId !== p) fail(400, 'project_mismatch')
  const firstLine = Array.from(row.contentMd.split('\n')[0]).slice(0, 100).join('')
  const data =
    c.kind === 'public'
      ? {
          title: firstLine,
          descriptionMd: firstLine === row.contentMd ? '' : row.contentMd
        }
      : { title: tr('Follow-up of a private conversation') }
  const created = await createIssue(tx, a, p, data)
  await tx.rows(sql`UPDATE messages SET linked_issue_id=${created.id} WHERE id=${id}`)
  const [link] = await issueLinks(tx, a, c.id, [id])
  if (!link) fail(404, 'not_found')
  return { ...created, linkedIssue: link.linkedIssue }
}

export function messages(ctx: Context) {
  installIssueLinks(ctx)
  const { app, db } = ctx
  const { running } = calls(ctx)
  const path = channel + '/messages'
  /** Messages as this person finds them: what they speak of leads there, and where Aibo was called
   * stands what it is at. */
  const forReader = async (a: Actor, rows: Seen[]) => withCalls(ctx, a, await withNames(db, a, rows))
  /** Hands a message that calls Aibo over to it. The answer comes in its own time. */
  async function call(a: Actor, row: Seen, projectId?: string | null) {
    if (!assistantMention.test(row.contentMd)) return
    try {
      if (!ctx.hooks.delegate) fail(503, 'delegate_unavailable')
      // A conversation of the whole workspace needs no project, and never implies permission to
      // access one.
      await ctx.hooks.delegate(a, projectId ?? '', row.contentMd, row.id)
    } catch {
      await ctx.security.publish(
        { workspaceId: a.workspaceId, userId: a.user.id },
        {
          type: 'auth:notice',
          label: tr("The message was sent, but the work couldn't be handed over.")
        }
      )
    }
  }
  app.get(base + '/messages/:id', async (req) => {
    const a = await actor(ctx, req)
    return (await forReader(a, [await message(db, a, params(req).id)]))[0]
  })
  app.get(path, async (req) => {
    const a = await actor(ctx, req)
    const c = await getChannel(db, a, params(req).channelId)
    const q = z
      .object({
        parentMessageId: Id.optional(),
        before_message_id: Id.optional(),
        beforeMessageId: Id.optional(),
        limit: z.coerce.number().int().min(1).max(100).default(40),
        pinned: z.literal('true').optional(),
        q: z.string().trim().max(200).optional(),
        mentions: z.literal('true').optional()
      })
      .parse(req.query)
    const before = q.before_message_id ?? q.beforeMessageId
    const cursor = before ? await message(db, a, before, c.id) : undefined
    const parent = q.parentMessageId
    const all = q.pinned || q.mentions
    if (
      cursor &&
      !all &&
      cursor.parentMessageId !== (parent ?? null) &&
      (parent || !cursor.sharedToChannel)
    )
      fail(400, 'invalid_cursor')
    if (parent) await message(db, a, parent, c.id)
    const rows =
      await db.rows<Message>(sql`SELECT ${fields} FROM messages m JOIN channels c ON c.id=m.channel_id
 WHERE ${visible(a)} AND m.channel_id=${c.id} AND m.deleted_at IS NULL
 ${parent ? sql`AND m.parent_message_id=${parent}` : all ? sql.empty() : sql`AND (m.parent_message_id IS NULL OR m.shared_to_channel=1)`}
 ${q.q ? sql`AND lower(m.content_md) LIKE lower(${'%' + q.q.replace(/[!%_]/g, '!$&') + '%'}) ESCAPE '!'` : sql.empty()}
 ${q.pinned ? sql`AND m.is_pinned=1` : sql.empty()}
 ${q.mentions ? sql`AND ${mentioned(db, a.user.name)}` : sql.empty()}
 ${cursor ? sql`AND (m.created_at,m.id)<(${cursor.createdAt},${cursor.id})` : sql.empty()}
 ORDER BY m.created_at DESC,m.id DESC LIMIT ${q.limit}`)
    return forReader(a, await enrich(db, a, rows.reverse()))
  })
  app.post(path, async (req) => {
    const a = await actor(ctx, req)
    const d = sendInput.parse(req.body)
    const { row, inserted, c } = await db.transaction(async (tx) => {
      const target = params(req).channelId
      const origin = d.forwardFrom
      // Lock in a stable order for simultaneous forwards in both directions.
      const first =
        origin && origin.channelId < target ? await getChannel(tx, a, origin.channelId, true) : undefined
      const c = await getChannel(tx, a, target, true)
      await checkViewer(tx, req, a, c)
      if (origin) {
        const source =
          first ?? (origin.channelId === target ? c : await getChannel(tx, a, origin.channelId, true))
        if (source.kind !== 'public' && !origin.joinedAt) fail(403, 'membership_changed')
        await checkGrant(tx, a, source, origin.joinedAt ?? undefined)
        await message(tx, a, origin.messageId, source.id)
      }
      if (d.projectId) await checkProject(tx, a, d.projectId)
      if (c.projectId && d.projectId && c.projectId !== d.projectId) fail(400, 'project_mismatch')
      return { c, ...(await send(tx, a, c, d)) }
    })
    if (inserted) {
      await announceMessage(ctx, a, row)
      if (!d.forwardFrom) await call(a, row, c.projectId ?? d.projectId)
    }
    return (await forReader(a, [row]))[0]
  })
  /** The one who called has had enough. */
  app.delete(path + '/:id/answer', async (req, reply) => {
    const a = await actor(ctx, req)
    const { channelId, id } = params(req)
    await message(db, a, id, channelId)
    const call = running.get(id)
    if (call && call.userId !== a.user.id) fail(403, 'not_author')
    call?.stop()
    return reply.code(204).send()
  })
  app.post(channel + '/read', async (req) => {
    // The sole write here is the identified reader's own cursor. Guests may
    // read visible messages. They never supply a target user or mutate a room.
    const a = await ctx.security.actor(req, params(req).workspaceId, false)
    const { messageId } = z.strictObject({ messageId: Id }).parse(req.body)
    const channelId = params(req).channelId
    const result = await db.transaction(async (tx) => {
      const c = await getChannel(tx, a, channelId, true)
      await checkViewer(tx, req, a, c)
      return read(tx, a, c, messageId)
    })
    await ctx.security.publish(
      { workspaceId: a.workspaceId, userId: a.user.id, channelId },
      { type: 'channel:changed', channelId }
    )
    return result
  })
  app.post(path + '/:id/restore', async (req) => {
    const a = await actor(ctx, req)
    const { channelId, id } = params(req)
    const { row, c } = await db.transaction(async (tx) => {
      const c = await getChannel(tx, a, channelId, true)
      await writableChannel(tx, channelId)
      await checkViewer(tx, req, a, c)
      const deleted = await existing<{ parent: string | null; stamp: string }>(
        tx,
        sql`
        SELECT parent_message_id AS parent,created_at AS stamp FROM messages
        WHERE channel_id=${channelId} AND id=${id} AND author_id=${a.user.id} AND author_type='user'
        AND deleted_at>=${new Date(Date.now() - 30000).toISOString()}`
      )
      if (deleted.parent) await message(tx, a, deleted.parent, channelId)
      await tx.rows(sql`UPDATE messages SET deleted_at=NULL WHERE channel_id=${channelId} AND id=${id}`)
      await tx.rows(sql`UPDATE read_cursors SET unread_count=unread_count+1
        WHERE channel_id=${channelId} AND user_id<>${a.user.id}
        AND (last_read_message_id IS NULL OR (SELECT created_at FROM messages WHERE id=last_read_message_id)<${deleted.stamp})`)
      return { c, row: await message(tx, a, id, channelId) }
    })
    await announce(ctx, a, { type: 'channel:changed', channelId, messageId: id })
    if (row.parentMessageId)
      await announce(ctx, a, { type: 'channel:changed', channelId, messageId: row.parentMessageId })
    await call(a, row, c.projectId)
    return (await forReader(a, [row]))[0]
  })
  for (const action of ['reactions', 'promote', 'edit', 'remove'] as const) {
    const method = action === 'edit' ? 'PATCH' : action === 'remove' ? 'DELETE' : 'POST'
    app.route({
      method,
      url: path + '/:id' + (method === 'POST' ? '/' + action : ''),
      async handler(req) {
        const a = await actor(ctx, req)
        const { channelId, id } = params(req)
        const result = await db.transaction(async (tx) => {
          const c = await getChannel(tx, a, channelId, true)
          await writableChannel(tx, c.id)
          // Recheck the caller's original login and private-room membership
          // while holding the same channel lock as invitation changes.
          await checkViewer(tx, req, a, c)
          const row = await message(tx, a, id, c.id)
          if (action === 'promote') {
            const d = z.strictObject({ projectId: Id.optional() }).parse(req.body ?? {})
            return promoteMessage(tx, a, c, row, d.projectId)
          }
          if (action === 'reactions') {
            const { emoji } = z.strictObject({ emoji: z.string().trim().min(1).max(32) }).parse(req.body)
            const prior = await tx.one(
              sql`DELETE FROM message_reactions WHERE message_id=${id} AND user_id=${a.user.id} AND emoji=${emoji} RETURNING message_id`
            )
            if (!prior)
              await tx.rows(
                sql`INSERT INTO message_reactions(message_id,user_id,emoji) VALUES(${id},${a.user.id},${emoji})`
              )
          } else if (action === 'edit') {
            const { contentMd, isPinned } = z
              .strictObject({ contentMd: bodyText.optional(), isPinned: z.boolean().optional() })
              .parse(req.body)
            if (contentMd && row.authorId !== a.user.id) fail(403, 'not_author')
            await tx.rows(
              sql`UPDATE messages SET content_md=${contentMd ?? row.contentMd},is_pinned=${Number(isPinned ?? row.isPinned)},edited_at=${contentMd ? now() : row.editedAt} WHERE id=${id}`
            )
          } else {
            if (row.authorId !== a.user.id) fail(403, 'not_author')
            return remove(tx, row)
          }
          const next = await message(tx, a, id, c.id)
          return { ...next, room: c, rewritten: next.contentMd !== row.contentMd }
        })
        const before = running.get(id)
        if ('parent' in result) before?.drop()
        else if ('rewritten' in result) {
          const { room, rewritten, ...row } = result
          if (rewritten) {
            before?.drop()
            await call(a, row, room.projectId ?? before?.p)
          }
          await announce(ctx, a, { type: 'channel:changed', channelId, messageId: id })
          return (await forReader(a, [row]))[0]
        }
        await announce(ctx, a, { type: 'channel:changed', channelId, messageId: id })
        if ('parent' in result && result.parent)
          await announce(ctx, a, { type: 'channel:changed', channelId, messageId: result.parent })
        if ('issueKey' in result) await changed(ctx, a, result)
        return result
      }
    })
  }
}
