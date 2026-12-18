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
  now,
  checkMembers,
  getChannel,
  params,
  visible
} from './common.ts'
import { activity, channelState, rooms, writableChannel, invite, checkViewer } from './buzz.ts'
import { catalog } from './catalog.ts'
import { issues } from './issues.ts'
import { messages } from './messages.ts'
import { attachments } from './attachments.ts'

export const installWork: Module = async (ctx) => {
  const { app, db } = ctx
  activity(ctx)
  catalog(ctx)
  issues(ctx)
  messages(ctx)
  attachments(ctx)
  app.get(base + '/channels', async (req) => {
    const { projectId } = z.object({ projectId: Id.optional() }).parse(req.query)
    const a = await actor(ctx, req, projectId)
    return rooms(db, a, projectId)
  })
  app.get(
    channel,
    async (req) =>
      (await rooms(db, await actor(ctx, req), undefined, params(req).channelId))[0] ??
      fail(404, 'channel_not_found')
  )
  const input = z.strictObject({
    name: Label,
    isSolo: z.boolean().default(false),
    kind: ChannelKind.default('public'),
    projectId: Id.nullish(),
    topic: z.string().max(1000).default(''),
    memberIds: z.array(Id).max(256).default([])
  })
  app.post(base + '/channels', async (req) => {
    const d = input.parse(req.body)
    const a = await actor(ctx, req, d.projectId ?? undefined)
    const members = [...new Set([a.user.id, ...d.memberIds])]
    if (d.isSolo && (d.kind !== 'private' || members.length !== 1 || !d.projectId))
      fail(400, 'invalid_solo')
    if ((d.kind === 'dm' && members.length !== 2) || (d.kind === 'group_dm' && members.length < 3))
      fail(400, 'invalid_participants')
    const id = randomUUID()
    const c = await db.transaction(async (tx) => {
      await checkMembers(tx, a, members)
      await tx.rows(
        sql`INSERT INTO channels(id,workspace_id,project_id,name,kind,topic,created_by,is_solo) VALUES(${id},${a.workspaceId},${d.projectId ?? null},${d.name},${d.kind},${d.topic},${a.user.id},${Number(d.isSolo)})`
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
    const d = z
      .strictObject({
        name: Label.optional(),
        topic: z.string().max(1000).optional(),
        archived: z.boolean().optional()
      })
      .parse(req.body)
    const c = await db.transaction(async (tx) => {
      const current = await getChannel(tx, a, params(req).channelId, true)
      await checkViewer(tx, req, a, current)
      if (current.createdBy !== a.user.id) fail(403, 'not_channel_owner')
      if (d.archived === undefined || d.name !== undefined || d.topic !== undefined)
        await writableChannel(tx, current.id)
      await tx.rows(sql`UPDATE channels SET name=${d.name ?? current.name},topic=${d.topic ?? current.topic}
        ${d.archived === undefined ? sql.empty() : sql`,archived_at=${d.archived ? now() : null}`} WHERE id=${current.id}`)
      return current
    })
    await announce(ctx, a, { type: 'channel:changed', channelId: c.id })
    return (await rooms(db, a, undefined, c.id))[0] ?? fail(404, 'channel_not_found')
  })
  app.get(channel + '/members', async (req) => {
    const a = await actor(ctx, req)
    const c = await getChannel(db, a, params(req).channelId)
    return db.rows(
      sql`SELECT cm.user_id AS "userId",u.name,cm.role,cm.notify_level AS "notifyLevel" FROM channel_members cm JOIN users u ON u.id=cm.user_id JOIN workspace_members wm ON wm.user_id=u.id AND wm.workspace_id=${a.workspaceId} WHERE cm.channel_id=${c.id} ORDER BY u.name`
    )
  })
  // A short-lived, single-use receipt authorizes only the owner's reversal of
  // their own removal. It never authorizes arbitrary invitations to an archive.
  const removals = new Map<
    string,
    {
      receipt: string
      until: number
      notifyLevel: string
      cursor: string | null
    }
  >()
  app.put(channel + '/members/:userId', async (req) => {
    const a = await actor(ctx, req)
    const { channelId, userId } = params(req)
    const { notifyLevel, undo } = z
      .strictObject({
        undo: Id.optional(),
        notifyLevel: z.enum(['all', 'mentions', 'none']).default('all')
      })
      .parse(req.body)
    await db.transaction(async (tx) => {
      const c = await getChannel(tx, a, channelId, true)
      await checkViewer(tx, req, a, c)
      const self = userId === a.user.id
      const state = await channelState(tx, c.id)
      if (!self && state.is_solo) fail(403, 'forbidden')
      if (!self && (c.createdBy !== a.user.id || c.kind.endsWith('dm'))) fail(403, 'forbidden')
      await checkMembers(tx, a, [userId])
      if (undo) {
        const key = JSON.stringify([channelId, userId])
        const prior = removals.get(key)
        if (self || !prior || prior.receipt !== undo || prior.until < Date.now())
          fail(409, 'removal_expired')
        const restored = await tx.one(sql`INSERT INTO channel_members(channel_id,user_id,notify_level)
          VALUES(${channelId},${userId},${prior.notifyLevel}) ON CONFLICT DO NOTHING RETURNING user_id`)
        if (!restored) fail(409, 'already_member')
        if (c.kind === 'private') {
          await tx.rows(sql`INSERT INTO read_cursors(user_id,channel_id,last_read_message_id,unread_count)
            VALUES(${userId},${channelId},${prior.cursor},(SELECT count(*) FROM messages m
              WHERE m.channel_id=${channelId} AND m.deleted_at IS NULL AND m.author_id<>${userId}
              AND (${prior.cursor ?? ''}='' OR m.created_at>(SELECT created_at FROM messages WHERE id=${prior.cursor}))))
            ON CONFLICT DO NOTHING`)
        }
        removals.delete(key)
        return
      }
      if (state.archived_at) fail(409, 'channel_archived')
      if (self)
        await tx.rows(
          sql`INSERT INTO channel_members(channel_id,user_id,notify_level) VALUES(${channelId},${userId},${notifyLevel}) ON CONFLICT(channel_id,user_id) DO UPDATE SET notify_level=excluded.notify_level`
        )
      else await invite(tx, c, userId)
    })
    await announce(ctx, a, { type: 'channel:changed', channelId })
    return { userId }
  })
  app.delete(channel + '/members/:userId', async (req) => {
    const a = await actor(ctx, req)
    const { channelId, userId } = params(req)
    const result = await db.transaction(async (tx) => {
      const c = await getChannel(tx, a, channelId, true)
      await checkViewer(tx, req, a, c)
      if (
        c.kind.endsWith('dm') ||
        userId === c.createdBy ||
        !(c.createdBy === a.user.id || userId === a.user.id)
      )
        fail(403, 'forbidden')
      const removed = await tx.one<{ notify_level: string }>(
        sql`DELETE FROM channel_members WHERE channel_id=${channelId} AND user_id=${userId} RETURNING notify_level`
      )
      if (!removed) return
      const cursor =
        c.kind === 'private'
          ? await tx.one<{ last_read_message_id: string | null }>(sql`DELETE FROM read_cursors
          WHERE channel_id=${channelId} AND user_id=${userId} RETURNING last_read_message_id`)
          : undefined
      return {
        revoked: c.kind === 'private',
        notifyLevel: removed.notify_level,
        cursor: cursor?.last_read_message_id ?? null
      }
    })
    const key = JSON.stringify([channelId, userId])
    const undo = result && userId !== a.user.id ? randomUUID() : undefined
    if (result) removals.delete(key)
    if (undo && result) {
      const entry = { ...result, receipt: undo, until: Date.now() + 30000 }
      removals.set(key, entry)
      setTimeout(() => {
        if (removals.get(key) === entry) removals.delete(key)
      }, 30000).unref()
    }
    // The hub correctly excludes former members from channel events. Invalidate
    // their open views separately, without sending a channel ID or private text.
    if (result?.revoked) {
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
    return { userId, undo }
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
