import { ClientEvent, Id, ServerEvent } from '@aibo/protocol'
import { WebSocket } from 'ws'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Audience, type Context } from '../contract.ts'
import { membership, now } from './identity.ts'

type Client = { socket: WebSocket; actor: Actor }
type Target = Audience & { deviceId?: string }

export function hub(ctx: Context) {
  const { app, db } = ctx
  const clients = new Set<Client>()
  const pending = new WeakMap<FastifyRequest, Actor>()

  function close(client: Client) {
    clients.delete(client)
    client.socket.close(1008, 'access_revoked')
  }
  function send(client: Client, event: ServerEvent) {
    const { socket } = client
    if (!clients.has(client) || socket.readyState !== WebSocket.OPEN) return
    if (socket.bufferedAmount > 2 * 1024 * 1024) return close(client)
    socket.send(JSON.stringify(event))
  }
  async function allowed(client: Client, channelId?: string) {
    const { workspaceId, user, deviceId } = client.actor
    const session =
      await db.one(sql`SELECT 1 FROM workspace_members m JOIN auth_sessions s ON m.user_id=s.user_id
      WHERE m.workspace_id=${workspaceId} AND m.user_id=${user.id} AND s.device_id=${deviceId} AND s.expires_at>${now()}`)
    if (!session) {
      close(client)
      return false
    }
    if (channelId !== undefined) {
      return !!(await db.one(sql`SELECT 1 FROM channels c WHERE c.id=${channelId} AND c.workspace_id=${workspaceId}
        AND (c.kind='public' OR EXISTS(SELECT 1 FROM channel_members cm WHERE cm.channel_id=c.id AND cm.user_id=${user.id}))`))
    }
    return true
  }
  async function publish(target: Target, raw: ServerEvent) {
    const event = ServerEvent.parse(raw)
    const privateCard = event.type === 'aibo:insert_card' && event.cardType === 'anchor'
    if ((event.type.startsWith('auth:') || privateCard) && !target.userId) fail(403, 'missing_audience')
    if (event.type === 'auth:2fa_required' && !target.deviceId) fail(403, 'missing_device')
    if (
      event.type === 'channel:message' &&
      event.message.channelId !== undefined &&
      event.message.channelId !== event.channelId
    )
      fail(403, 'invalid_audience')
    const channelId = 'channelId' in event ? event.channelId : target.channelId
    if (target.channelId !== undefined && target.channelId !== channelId) fail(403, 'invalid_audience')
    if (
      'projectId' in event &&
      event.projectId !== undefined &&
      !(await db.one(
        sql`SELECT id FROM projects WHERE id=${event.projectId} AND workspace_id=${target.workspaceId}`
      ))
    )
      return
    await Promise.all(
      [...clients].map(async (client) => {
        const { workspaceId, user, deviceId } = client.actor
        if (
          workspaceId !== target.workspaceId ||
          (target.userId !== undefined && user.id !== target.userId) ||
          (target.deviceId !== undefined && deviceId !== target.deviceId)
        )
          return
        if (await allowed(client, channelId)) send(client, event)
      })
    )
  }

  async function receive(client: Client, text: string) {
    if (!clients.has(client) || !(await allowed(client))) return
    const data = ClientEvent.parse(JSON.parse(text))
    if (data.type === 'ws:ping') return send(client, { type: 'ws:pong' })
    const actor = await membership(
      db,
      client.actor,
      client.actor.workspaceId,
      data.type !== 'canvas:selection_changed',
      data.projectId
    )
    if (!clients.has(client)) return
    if (!ctx.hooks.canvas) fail(503, 'canvas_unavailable')
    await ctx.hooks.canvas(actor, data)
  }
  app.get(
    '/api/ws',
    {
      websocket: true,
      preValidation: async (req) => {
        const { workspaceId } = z.strictObject({ workspaceId: Id }).parse(req.query)
        pending.set(req, await ctx.security.actor(req, workspaceId))
      }
    },
    (socket, req) => {
      const actor = pending.get(req)
      if (!actor) return socket.close(1008)
      const client = { socket, actor }
      clients.add(client)
      socket.on('close', () => clients.delete(client))
      socket.on('error', () => clients.delete(client))
      // Attach handlers synchronously. Serialize hook calls, with a bounded input backlog.
      let queue = allowed(client)
        .then((valid) => {
          if (valid)
            send(client, { type: 'ws:ready', userId: actor.user.id, workspaceId: actor.workspaceId })
        })
        .catch(() => close(client))
      let buffered = 0
      socket.on('message', (raw, binary) => {
        if (binary) return close(client)
        const text = raw.toString()
        buffered += text.length + 1024
        if (buffered > 2 * 1024 * 1024) return close(client)
        queue = queue
          .then(() => receive(client, text))
          .catch((err) => {
            const code =
              err instanceof SyntaxError || err instanceof z.ZodError
                ? 'invalid_event'
                : (err as { statusCode?: number })?.statusCode === 403
                  ? 'forbidden'
                  : 'event_rejected'
            send(client, { type: 'ws:error', code })
          })
          .finally(() => {
            buffered -= text.length + 1024
          })
      })
    }
  )
  const timer = setInterval(() => {
    for (const client of clients) void allowed(client).catch(() => close(client))
  }, 15000)
  timer.unref()
  app.addHook('preClose', async () => {
    clearInterval(timer)
    for (const client of clients) client.socket.terminate()
  })
  return {
    publish,
    revoke(deviceId: string) {
      for (const client of clients) if (client.actor.deviceId === deviceId) close(client)
    },
    disconnect(workspaceId: string, userId?: string) {
      for (const client of clients)
        if (client.actor.workspaceId === workspaceId && (!userId || userId === client.actor.user.id))
          close(client)
    }
  }
}
