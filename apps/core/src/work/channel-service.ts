import { createHash, randomUUID } from 'node:crypto'
import { ChannelKind, Id, Label, type Channel } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { membership } from '../security/identity.ts'
import {
  announce,
  channelFields,
  checkMembers,
  checkProject,
  getChannel,
  lock,
  visible
} from './common.ts'

export const channelInput = z.strictObject({
  name: Label,
  isSolo: z.boolean().default(false),
  kind: ChannelKind.default('public'),
  projectId: Id.nullish(),
  topic: z.string().max(1000).default(''),
  memberIds: z.array(Id).max(256).default([])
})
type Input = z.infer<typeof channelInput>

// Serialize name selection with other creates in this scope. SQLite starts
// transactions with BEGIN IMMEDIATE. Recheck write access under the lock.
async function lockScope(tx: Query, a: Actor, projectId?: string | null) {
  if (a.role === 'guest') fail(403, 'forbidden')
  if (projectId) {
    if (
      !(await tx.one(sql`SELECT id FROM projects WHERE id=${projectId} AND workspace_id=${a.workspaceId}
      AND archived_at IS NULL${lock(tx)}`))
    )
      fail(404, 'project_not_found')
  } else if (tx.dialect === 'pg') {
    await tx.one(sql`SELECT id FROM workspaces WHERE id=${a.workspaceId} FOR UPDATE`)
  }
  if (
    !(await tx.one(sql`SELECT 1 FROM workspace_members WHERE workspace_id=${a.workspaceId}
    AND user_id=${a.user.id} AND role<>'guest'${tx.dialect === 'pg' ? sql` FOR SHARE` : sql.empty()}`))
  )
    fail(403, 'forbidden')
}

async function insertChannel(tx: Query, a: Actor, id: string, d: Input) {
  const members = [...new Set([a.user.id, ...d.memberIds])]
  if (d.isSolo && (d.kind !== 'private' || members.length !== 1 || !d.projectId))
    fail(400, 'invalid_solo')
  if ((d.kind === 'dm' && members.length !== 2) || (d.kind === 'group_dm' && members.length < 3))
    fail(400, 'invalid_participants')
  await checkMembers(tx, a, members)
  const added =
    await tx.one(sql`INSERT INTO channels(id,workspace_id,project_id,name,kind,topic,created_by,is_solo)
    VALUES(${id},${a.workspaceId},${d.projectId ?? null},${d.name},${d.kind},${d.topic},${a.user.id},${Number(d.isSolo)})
    ON CONFLICT(id) DO NOTHING RETURNING id`)
  if (!added) fail(409, 'idempotency_conflict')
  for (const user of members)
    await tx.rows(sql`INSERT INTO channel_members(channel_id,user_id,role)
      VALUES(${id},${user},${user === a.user.id ? 'owner' : 'member'})`)
  return getChannel(tx, a, id)
}

export async function createChannel(ctx: Context, a: Actor, input: Input): Promise<Channel> {
  const channel = await ctx.db.transaction(async (tx) => {
    await lockScope(tx, a, input.projectId)
    return insertChannel(tx, a, randomUUID(), input)
  })
  await announce(ctx, a, { type: 'channel:changed', channelId: channel.id })
  return channel
}

const assistantInput = z.strictObject({
  name: Label.regex(/^[^\x00-\x1f\x7f]*$/).optional(),
  kind: z.enum(['private', 'public']).default('private'),
  topic: channelInput.shape.topic.refine((value) => !value.includes('\0'))
})
type Options = z.input<typeof assistantInput>

// Unlike the UI inventory, undefined here means workspace-only. Never return
// viewer recovery material, DMs, or archived conversations to the assistant.
function allowed(a: Actor, projectId?: string) {
  return sql`${visible(a)} AND c.archived_at IS NULL AND c.kind IN ('public','private')
    AND ${projectId === undefined ? sql`c.project_id IS NULL` : sql`c.project_id=${projectId}`}`
}

export async function listAssistantChannels(db: Query, a: Actor, projectId?: string) {
  return db.rows<Channel>(sql`SELECT ${channelFields} FROM channels c WHERE ${allowed(a, projectId)}
    ORDER BY c.name,c.id`)
}

/** Where Aibo may write while a project is open: in its channels and in those of the workspace. */
export async function assistantChannels(db: Query, a: Actor, project: string) {
  const common = await listAssistantChannels(db, a)
  return project ? [...(await listAssistantChannels(db, a, project)), ...common] : common
}

export async function findAssistantChannel(
  db: Query,
  a: Actor,
  projectId: string | undefined,
  name: string,
  kind: 'private' | 'public'
) {
  return db.one<Channel>(sql`SELECT ${channelFields} FROM channels c WHERE ${allowed(a, projectId)}
    AND c.kind=${kind} AND c.name=${name} ORDER BY c.created_at,c.id LIMIT 1`)
}

// The channel primary key is the durable creation receipt. Use a namespaced
// UUIDv8 because assistant turn IDs can also be non-UUID protocol IDs.
function turnChannelId(a: Actor, projectId: string | undefined, turnId: string) {
  const bytes = createHash('sha256')
    .update(JSON.stringify(['aibo.channel.v1', a.workspaceId, a.user.id, projectId, turnId]))
    .digest()
  bytes[6] = (bytes[6] & 15) | 0x80
  bytes[8] = (bytes[8] & 63) | 0x80
  const hex = bytes.toString('hex', 0, 16)
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join(
    '-'
  )
}

async function nextName(tx: Query, a: Actor, projectId?: string) {
  const used = new Set(
    (
      await tx.rows<{ name: string }>(sql`SELECT c.name FROM channels c
    WHERE ${allowed(a, projectId)} AND c.name LIKE ${tr('New channel') + '%'}`)
    ).map((r) => r.name)
  )
  let name = tr('New channel')
  for (let i = 2; used.has(name); i++) name = tr('New channel {i}', { i })
  return name
}

// A simultaneous retry on this server waits before checking for a receipt, so
// the user sees one Tier 1 notice. Never reuse another request's permissions.
const pending = new Map<string, Promise<unknown>>()

export async function ensureAssistantChannel(
  ctx: Context,
  a: Actor,
  projectId: string | undefined,
  turnId: string,
  opts: Options
): Promise<{ channel: Channel; created: boolean }> {
  const input = assistantInput.parse(opts)
  const id = turnChannelId(a, projectId, Id.parse(turnId))
  if (a.role === 'guest') fail(403, 'forbidden')
  const run = () => ensure(ctx, a, projectId, id, input)
  const work = (pending.get(id) ?? Promise.resolve()).then(run, run)
  pending.set(id, work)
  try {
    return await work
  } finally {
    if (pending.get(id) === work) pending.delete(id)
  }
}

async function ensure(
  ctx: Context,
  a: Actor,
  projectId: string | undefined,
  id: string,
  { name, kind, topic }: z.infer<typeof assistantInput>
) {
  await membership(ctx.db, a, a.workspaceId, true, projectId)
  if (projectId) await checkProject(ctx.db, a, projectId)

  async function lookup(db: Query) {
    // An old turn must not switch to a different room after archival or
    // access revocation, even if a new room now has the same name.
    if (
      await db.one(sql`SELECT 1 FROM channels WHERE id=${id} AND workspace_id=${a.workspaceId}
      AND created_by=${a.user.id}`)
    ) {
      return (
        (await db.one<Channel>(sql`SELECT ${channelFields} FROM channels c
        WHERE c.id=${id} AND ${allowed(a, projectId)} AND c.kind=${kind}`)) ??
        fail(409, 'idempotency_conflict')
      )
    }
    if (name) return findAssistantChannel(db, a, projectId, name, kind)
  }

  // The guard queries the main connection and emits a user-only notice. Keep
  // it outside the transaction and skip it when there is no write to perform.
  const prior = await lookup(ctx.db)
  if (prior) return { channel: prior, created: false }
  await ctx.security.guard(a, {
    tier: 1,
    action: 'channel.create',
    projectId,
    label: kind === 'private' ? tr('Create a private channel') : tr('Create a public channel'),
    payload: { id, name: name ?? null, kind, topic }
  })
  const result = await ctx.db.transaction(async (tx) => {
    await lockScope(tx, a, projectId)
    const existing = await lookup(tx)
    if (existing) return { channel: existing, created: false }
    const channel = await insertChannel(tx, a, id, {
      name: name ?? (await nextName(tx, a, projectId)),
      kind,
      topic,
      projectId,
      memberIds: [],
      isSolo: false
    })
    return { channel, created: true }
  })
  if (result.created) await announce(ctx, a, { type: 'channel:changed', channelId: id })
  return result
}
