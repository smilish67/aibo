import { randomUUID } from 'node:crypto'
import { ChannelKind, Id, Label } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { type Module, fail } from '../contract.ts'
import {
  actor,
  announce,
  base,
  channel,
  channelFields,
  checkMembers,
  getChannel,
  params,
  visible
} from './common.ts'
import { catalog } from './catalog.ts'
import { issues } from './issues.ts'
import { messages } from './messages.ts'
import { attachments } from './attachments.ts'

export const installWork: Module = async (ctx) => {
  const { app, db } = ctx
  catalog(ctx)
  issues(ctx)
  messages(ctx)
  attachments(ctx)
  app.get(base + '/channels', async (req) => {
    const { projectId } = z.object({ projectId: Id.optional() }).parse(req.query)
    const a = await actor(ctx, req, projectId)
    return db.rows(sql`SELECT ${channelFields},coalesce(r.unread_count,0) AS "unreadCount",r.last_read_message_id AS "lastReadMessageId"
 FROM channels c LEFT JOIN read_cursors r ON r.channel_id=c.id AND r.user_id=${a.user.id}
 WHERE ${visible(a)} ${projectId ? sql`AND c.project_id=${projectId}` : sql.empty()} ORDER BY c.kind,c.name,c.id`)
  })
  app.get(channel, async (req) => getChannel(db, await actor(ctx, req), params(req).channelId))
  const input = z.strictObject({
    name: Label,
    kind: ChannelKind.default('public'),
    projectId: Id.nullish(),
    topic: z.string().max(1000).default(''),
    memberIds: z.array(Id).max(256).default([])
  })
  app.post(base + '/channels', async (req) => {
    const d = input.parse(req.body)
    const a = await actor(ctx, req, d.projectId ?? undefined)
    const members = [...new Set([a.user.id, ...d.memberIds])]
    if ((d.kind === 'dm' && members.length !== 2) || (d.kind === 'group_dm' && members.length < 3))
      fail(400, 'invalid_participants')
    const id = randomUUID()
    const c = await db.transaction(async (tx) => {
      await checkMembers(tx, a, members)
      await tx.rows(
        sql`INSERT INTO channels(id,workspace_id,project_id,name,kind,topic,created_by) VALUES(${id},${a.workspaceId},${d.projectId ?? null},${d.name},${d.kind},${d.topic},${a.user.id})`
      )
      for (const user of members)
        await tx.rows(
          sql`INSERT INTO channel_members(channel_id,user_id,role) VALUES(${id},${user},${user === a.user.id ? 'owner' : 'member'})`
        )
      return getChannel(tx, a, id)
    })
    await announce(ctx, a, { type: 'channel:changed', channelId: id })
    return c
  })
  app.patch(channel, async (req) => {
    const a = await actor(ctx, req)
    const c = await getChannel(db, a, params(req).channelId)
    if (c.createdBy !== a.user.id) fail(403, 'not_channel_owner')
    const d = z
      .strictObject({ name: Label.optional(), topic: z.string().max(1000).optional() })
      .parse(req.body)
    await db.rows(
      sql`UPDATE channels SET name=${d.name ?? c.name},topic=${d.topic ?? c.topic} WHERE id=${c.id}`
    )
    await announce(ctx, a, { type: 'channel:changed', channelId: c.id })
    return getChannel(db, a, c.id)
  })
  app.get(channel + '/members', async (req) => {
    const a = await actor(ctx, req)
    const c = await getChannel(db, a, params(req).channelId)
    return db.rows(
      sql`SELECT cm.user_id AS "userId",u.name,cm.role,cm.notify_level AS "notifyLevel" FROM channel_members cm JOIN users u ON u.id=cm.user_id JOIN workspace_members wm ON wm.user_id=u.id AND wm.workspace_id=${a.workspaceId} WHERE cm.channel_id=${c.id} ORDER BY u.name`
    )
  })
  app.put(channel + '/members/:userId', async (req) => {
    const a = await actor(ctx, req)
    const { channelId, userId } = params(req)
    const { notifyLevel } = z
      .strictObject({ notifyLevel: z.enum(['all', 'mentions', 'none']).default('all') })
      .parse(req.body)
    await db.transaction(async (tx) => {
      const c = await getChannel(tx, a, channelId, true)
      const self = userId === a.user.id
      if (!self && (c.createdBy !== a.user.id || c.kind.endsWith('dm'))) fail(403, 'forbidden')
      await checkMembers(tx, a, [userId])
      if (self)
        await tx.rows(
          sql`INSERT INTO channel_members(channel_id,user_id,notify_level) VALUES(${channelId},${userId},${notifyLevel}) ON CONFLICT(channel_id,user_id) DO UPDATE SET notify_level=excluded.notify_level`
        )
      else
        await tx.rows(
          sql`INSERT INTO channel_members(channel_id,user_id) VALUES(${channelId},${userId}) ON CONFLICT DO NOTHING`
        )
    })
    await announce(ctx, a, { type: 'channel:changed', channelId })
    return { userId }
  })
  app.delete(channel + '/members/:userId', async (req) => {
    const a = await actor(ctx, req)
    const { channelId, userId } = params(req)
    const revoked = await db.transaction(async (tx) => {
      const c = await getChannel(tx, a, channelId, true)
      if (
        c.kind.endsWith('dm') ||
        userId === c.createdBy ||
        !(c.createdBy === a.user.id || userId === a.user.id)
      )
        fail(403, 'forbidden')
      const removed = await tx.one(
        sql`DELETE FROM channel_members WHERE channel_id=${channelId} AND user_id=${userId} RETURNING user_id`
      )
      await tx.rows(sql`DELETE FROM read_cursors WHERE channel_id=${channelId} AND user_id=${userId}`)
      return removed && c.kind === 'private'
    })
    // The hub correctly excludes former members from channel events. Invalidate
    // their open views separately, without sending a channel ID or private text.
    if (revoked) {
      const target = { workspaceId: a.workspaceId, userId }
      await ctx.security.publish(target, {
        type: 'auth:notice',
        label: '비공개 채널 접근 권한이 변경되었습니다.'
      })
      // Desktops also cache hydrated thread previews. Send only shared board
      // IDs so each open board refetches through its normal access checks.
      const payload = db.dialect === 'pg' ? sql`b.payload_json::json` : sql`b.payload_json`
      const refs = await db.rows<{ projectId: string; blockId: string }>(
        sql`SELECT b.project_id AS "projectId", b.id AS "blockId"
          FROM board_cards b JOIN projects p ON p.id=b.project_id
          JOIN messages m ON m.id=(${payload} ->> 'refId')
          WHERE p.workspace_id=${a.workspaceId} AND b.card_type='live_ref'
            AND (${payload} ->> 'refType')='thread' AND m.channel_id=${channelId}`
      )
      for (const ref of refs) await ctx.security.publish(target, { type: 'board:changed', ...ref })
    }
    await announce(ctx, a, { type: 'channel:changed', channelId })
    return { userId }
  })
  app.get(base + '/search', async (req) => {
    const { q, projectId } = z.object({ q: Label, projectId: Id.optional() }).parse(req.query)
    const a = await actor(ctx, req, projectId)
    const terms = q.match(/[\p{L}\p{N}]+/gu)
    if (!terms) return []
    const match = terms.map((t) => '"' + t + '"').join(' AND ')
    const issueMatch =
      db.dialect === 'pg'
        ? sql`i.search_vector @@ plainto_tsquery('simple',${q})`
        : sql`i.id IN (SELECT id FROM issues_fts WHERE issues_fts MATCH ${match})`
    const messageMatch =
      db.dialect === 'pg'
        ? sql`m.search_vector @@ plainto_tsquery('simple',${q})`
        : sql`m.id IN (SELECT id FROM messages_fts WHERE messages_fts MATCH ${match})`
    return db.rows(sql`SELECT 'issue' AS kind,i.id,i.project_id AS "projectId",i.issue_key AS "issueKey",i.title,substr(i.description_md,1,240) AS summary,NULL AS "channelId",NULL AS "parentMessageId",i.updated_at AS "updatedAt"
 FROM active_issues i JOIN projects p ON p.id=i.project_id WHERE p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL AND ${issueMatch} ${projectId ? sql`AND i.project_id=${projectId}` : sql.empty()}
 UNION ALL SELECT 'thread',m.id,c.project_id,NULL,c.name,substr(m.content_md,1,240),c.id,m.parent_message_id,m.created_at FROM messages m JOIN channels c ON c.id=m.channel_id
 WHERE ${visible(a)} AND m.deleted_at IS NULL AND ${messageMatch} ${projectId ? sql`AND c.project_id=${projectId}` : sql.empty()} ORDER BY "updatedAt" DESC LIMIT 100`)
  })
}
