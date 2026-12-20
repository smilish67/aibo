import { randomUUID } from 'node:crypto'
import { challengeTtlMs, Id, Label, type User } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Context, type Security } from '../contract.ts'
import { membership, now } from './identity.ts'
import { enqueue, injection, type Publish } from './approvals.ts'

type ChallengeRow = {
  id: string
  user_id: string
  workspace_id: string
  project_id: string
  anchor_id: string
  device_id: string
  approval_id: string
  expires_at: string
}
type Options = Parameters<Security['challenge']>[1]
type Live = { inject: Options['inject']; timer: NodeJS.Timeout; deadline: number }

// Parse the single-field JSON envelope in place. Never materialize a JS string
// containing the code. An invalid envelope is wiped just like a valid one.
function digits(body: Buffer) {
  let offset = 0
  function take(token: string) {
    while ([9, 10, 13, 32].includes(body[offset])) offset++
    for (let i = 0; i < token.length; i++)
      if (body[offset++] !== token.charCodeAt(i)) fail(400, 'invalid_code')
  }
  take('{')
  take('"code"')
  take(':')
  take('"')
  const bytes = body.subarray(offset, offset + 6)
  if (bytes.length !== 6 || bytes.some((b) => b < 48 || b > 57)) fail(400, 'invalid_code')
  offset += 6
  if (body[offset++] !== 34) fail(400, 'invalid_code')
  take('}')
  take('')
  if (offset !== body.length) fail(400, 'invalid_code')
  return bytes
}

function audience(row: ChallengeRow) {
  return { workspaceId: row.workspace_id, userId: row.user_id, deviceId: row.device_id }
}

// The default area can predate project_areas. Every other area is private
// to one user in one project and must still exist.
function availableAnchor(workspaceId: string) {
  return sql`s.status IN ('active','waiting_approval','waiting_2fa')
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id=s.project_id
      AND p.workspace_id=${workspaceId} AND p.archived_at IS NULL)
    AND (s.area_id='main' OR EXISTS (SELECT 1 FROM project_areas r
      WHERE r.project_id=s.project_id AND r.user_id=s.user_id AND r.id=s.area_id))`
}

export async function challenges(ctx: Context, publish: Publish) {
  const { app, db } = ctx
  const callbacks = new Map<string, Live>()
  function forget(id: string) {
    clearTimeout(callbacks.get(id)?.timer)
    callbacks.delete(id)
  }
  async function pause(row: ChallengeRow, tx: Query = db) {
    return tx.one(sql`UPDATE session_anchors SET status='waiting_2fa'
      WHERE id=${row.anchor_id} AND user_id=${row.user_id} AND project_id=${row.project_id}
        AND status IN ('active','waiting_approval','waiting_2fa') RETURNING id`)
  }
  function notifyPaused(row: ChallengeRow) {
    return publish(
      { workspaceId: row.workspace_id, userId: row.user_id },
      {
        type: 'anchor:updated',
        projectId: row.project_id,
        anchorId: row.anchor_id,
        status: 'waiting_2fa'
      }
    )
  }
  async function expire(approvalId: string) {
    const result = await db.transaction(async (tx) => {
      const row = await tx.one<ChallengeRow>(sql`UPDATE auth_challenges SET consumed_at=${now()}
        WHERE approval_id=${approvalId} AND consumed_at IS NULL RETURNING *`)
      if (!row) return
      await tx.rows(sql`UPDATE approvals SET status='expired',resolved_at=${now()}
        WHERE id=${approvalId} AND status IN ('pending','approved')`)
      return { row, paused: await pause(row, tx) }
    })
    if (!result) return
    const { row, paused } = result
    forget(row.id)
    if (paused) await notifyPaused(row)
    await publish(audience(row), { type: 'auth:resolved', id: row.id })
    await publish(audience(row), { type: 'auth:resolved', id: approvalId })
  }
  // A single Core owns the browser callbacks. They cannot survive a restart.
  async function sweep(all = false) {
    const rows = await db.rows<{
      approval_id: string
    }>(sql`SELECT approval_id FROM auth_challenges WHERE consumed_at IS NULL
      ${
        all
          ? sql``
          : sql`AND (expires_at<=${now()} OR NOT EXISTS (SELECT 1 FROM auth_sessions s
         WHERE s.user_id=auth_challenges.user_id AND s.device_id=auth_challenges.device_id AND s.expires_at>${now()}))`
      }`)
    for (const row of rows) await expire(row.approval_id)
  }
  await sweep(true)
  const sweepTimer = setInterval(() => void sweep().catch(() => {}), 15000)
  sweepTimer.unref()
  app.addHook('preClose', async () => {
    clearInterval(sweepTimer)
    for (const id of callbacks.keys()) forget(id)
  })

  const challenge: Security['challenge'] = async (actor, opts) => {
    const { user, workspaceId } = actor
    const { projectId, anchorId, deviceId, inject } = opts
    const label = Label.parse(opts.label)
    Id.parse(deviceId)
    Id.parse(anchorId)
    if (typeof inject !== 'function') fail(400, 'missing_injector')
    const id = randomUUID()
    const deadline = Date.now() + challengeTtlMs
    const expiresAt = new Date(deadline).toISOString()
    const approvalId = await db.transaction(async (tx) => {
      await membership(tx, actor, workspaceId, true, projectId)
      if (
        !(await tx.one(
          sql`SELECT 1 FROM auth_sessions WHERE user_id=${user.id} AND device_id=${deviceId} AND expires_at>${now()}`
        ))
      )
        fail(403, 'invalid_device')
      const anchor =
        await tx.one(sql`SELECT s.id FROM session_anchors s WHERE s.id=${anchorId} AND s.project_id=${projectId}
        AND s.user_id=${user.id} AND ${availableAnchor(workspaceId)} ${tx.dialect === 'pg' ? sql`FOR UPDATE` : sql``}`)
      if (!anchor) fail(404, 'anchor_unavailable')
      if (
        await tx.one(
          sql`SELECT id FROM auth_challenges WHERE anchor_id=${anchorId} AND consumed_at IS NULL`
        )
      )
        fail(409, 'challenge_pending')
      const approvalId = await enqueue(
        tx,
        actor,
        { tier: 2, action: injection, label, projectId, payload: { id, anchorId, deviceId } },
        expiresAt
      )
      await tx.rows(sql`INSERT INTO auth_challenges(id,user_id,workspace_id,project_id,device_id,anchor_id,approval_id,label,expires_at)
        VALUES(${id},${user.id},${workspaceId},${projectId},${deviceId},${anchorId},${approvalId},${label},${expiresAt})`)
      return approvalId
    })
    const timer = setTimeout(
      () => {
        forget(id)
        // The sweep retries unfinished expiry work after transient database errors.
        void expire(approvalId).catch(() => {})
      },
      Math.max(0, deadline - Date.now())
    )
    timer.unref()
    callbacks.set(id, { inject, timer, deadline })
    const target = { workspaceId, userId: user.id, deviceId }
    await publish(target, { type: 'auth:approval_required', approvalId, label, projectId })
    await publish(target, {
      type: 'auth:2fa_required',
      challengeId: id,
      label,
      projectId,
      anchorId,
      expiresAt
    })
    return id
  }
  app.get('/api/workspaces/:workspaceId/challenges', async (req) => {
    const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
    const { user, deviceId } = await ctx.security.actor(req, workspaceId, true)
    const time = now()
    // Removing a card doesn't cancel authentication. Only offer a navigation
    // destination while the owner's corresponding board card is visible.
    return db.rows(sql`SELECT c.id,c.id AS "challengeId",c.project_id AS "projectId",c.anchor_id AS "anchorId",
      CASE WHEN EXISTS (SELECT 1 FROM board_cards b WHERE b.project_id=s.project_id AND b.id=s.id
        AND b.card_type='anchor' AND b.removed_at IS NULL AND (b.personal=0 OR b.created_by=s.user_id))
        THEN s.area_id END AS "areaId",
      c.approval_id AS "approvalId",a.status AS "approvalStatus",c.label,c.expires_at AS "expiresAt"
      FROM auth_challenges c JOIN approvals a ON a.id=c.approval_id AND a.user_id=c.user_id
        AND a.project_id=c.project_id AND a.workspace_id=c.workspace_id AND a.action=${injection}
      JOIN session_anchors s ON s.id=c.anchor_id AND s.project_id=c.project_id AND s.user_id=c.user_id
      WHERE c.user_id=${user.id} AND ${availableAnchor(workspaceId)}
        AND c.workspace_id=${workspaceId} AND c.device_id=${deviceId} AND c.consumed_at IS NULL
        AND c.expires_at>${time} AND a.expires_at>${time} AND a.status IN ('pending','approved') ORDER BY c.created_at,c.id`)
  })
  await app.register(async (scoped) => {
    scoped.removeAllContentTypeParsers()
    scoped.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) =>
      done(null, body)
    )
    scoped.post('/api/auth/2fa/:challengeId', { bodyLimit: 128 }, async (req) => {
      const body = req.body
      req.body = undefined
      if (!Buffer.isBuffer(body)) fail(400, 'invalid_code')
      try {
        const { challengeId } = z.object({ challengeId: Id }).parse(req.params)
        const { user, deviceId } = await ctx.security.principal(req)
        return await consume(challengeId, user, deviceId, digits(body))
      } finally {
        body.fill(0)
      }
    })
  })

  async function consume(id: string, user: User, deviceId: string, bytes: Buffer) {
    const live = callbacks.get(id)
    if (!live || Date.now() >= live.deadline) fail(410, 'challenge_unavailable')
    const row = await db.transaction(async (tx) => {
      const row =
        await tx.one<ChallengeRow>(sql`SELECT * FROM auth_challenges WHERE id=${id} AND user_id=${user.id}
        AND device_id=${deviceId} AND expires_at>${now()} AND consumed_at IS NULL`)
      if (!row) fail(410, 'challenge_unavailable')
      await membership(tx, { user, deviceId }, row.workspace_id, true, row.project_id)
      if (
        !(await tx.one(sql`UPDATE auth_challenges SET consumed_at=${now()} WHERE id=${id} AND consumed_at IS NULL
        AND expires_at>${now()} AND EXISTS(SELECT 1 FROM session_anchors s WHERE s.id=${row.anchor_id}
          AND s.project_id=${row.project_id} AND s.user_id=${user.id} AND ${availableAnchor(row.workspace_id)})
        AND EXISTS(SELECT 1 FROM auth_sessions WHERE device_id=${deviceId} AND user_id=${user.id}
          AND expires_at>${now()}) RETURNING id`))
      )
        fail(410, 'challenge_unavailable')
      if (
        !(await tx.one(sql`UPDATE approvals SET status='consumed' WHERE id=${row.approval_id}
        AND workspace_id=${row.workspace_id} AND user_id=${user.id} AND project_id=${row.project_id}
        AND action=${injection} AND expires_at>${now()} AND status='approved' RETURNING id`))
      )
        fail(409, 'approval_required', { approvalId: row.approval_id })
      return row
    })
    forget(id)
    if (Date.now() >= Math.min(live.deadline, Date.parse(row.expires_at))) {
      if (await pause(row)) await notifyPaused(row)
      fail(410, 'challenge_unavailable')
    }
    try {
      await live.inject(bytes)
    } catch {
      bytes.fill(0)
      if (await pause(row)) await notifyPaused(row)
      fail(409, 'injection_failed')
    } finally {
      bytes.fill(0)
      await publish(audience(row), { type: 'auth:resolved', id })
    }
    return { ok: true }
  }
  return { challenge, expire }
}
