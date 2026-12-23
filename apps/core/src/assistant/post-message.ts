import { AssistantLink, AssistantSubject, Id, Label } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { digest, now } from '../security/identity.ts'
import { listAssistantChannels } from '../work/channel-service.ts'
import { announce, bodyText, getChannel, visible } from '../work/common.ts'
import { sendAssistantMessage } from '../work/messages.ts'
import type { Answer } from './grounding.ts'
import { scrub } from './model.ts'

const request = z.strictObject({
  channel: Label.optional(),
  reply: z.boolean().optional(),
  text: bodyText
})
type Args = z.infer<typeof request>
type Input = { subject?: AssistantSubject; last?: AssistantLink }
type Result = { answer: Answer; refused?: boolean; facts?: unknown }
const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase()

// A channel name is a selector, never an ID or a substring search. Only the
// host's foreground subject or single recent link can identify a thread.
async function resolve(db: Query, a: Actor, p: string, args: Args, { subject, last }: Input) {
  const foreground = subject?.kind === 'channel' || subject?.kind === 'thread' ? subject : undefined
  const ref = foreground ?? last
  const rooms = await listAssistantChannels(db, a, p || undefined)
  const named = args.channel && normalize(args.channel)
  const matches = named ? rooms.filter((c) => normalize(c.name) === named) : []
  if (args.channel && matches.length !== 1) return
  if (args.reply && ref?.kind !== 'thread') return

  const thread =
    ref?.kind === 'thread' && (!named || args.reply || foreground)
      ? await db.one<{ channel: string; root: string }>(sql`
        SELECT m.channel_id AS channel,r.id AS root FROM messages m
        JOIN channels c ON c.id=m.channel_id
        JOIN messages r ON r.id=coalesce(m.parent_message_id,m.id) AND r.channel_id=m.channel_id
        WHERE m.id=${ref.id} AND ${visible(a)} AND c.archived_at IS NULL
        AND m.deleted_at IS NULL AND r.deleted_at IS NULL AND r.parent_message_id IS NULL`)
      : undefined
  const referenced = ref?.kind === 'channel' ? ref.id : thread?.channel
  const room = matches[0] ?? rooms.find((c) => c.id === referenced)
  if (!room || (args.reply && thread?.channel !== room.id)) return

  const grant =
    room.kind === 'public'
      ? null
      : await db.one<{ joined: string }>(sql`
    SELECT joined_at AS joined FROM channel_members WHERE channel_id=${room.id} AND user_id=${a.user.id}`)
  if (grant === undefined) return
  const joinedAt = grant?.joined ?? null
  if (foreground && referenced === room.id && foreground.joinedAt !== joinedAt) return
  // Recent links carry no membership epoch. Require a current visible grant
  // or an explicit name before addressing a private room.
  if (joinedAt && !named && !foreground) return
  return { channelId: room.id, joinedAt, parentMessageId: args.reply ? thread?.root : undefined }
}

async function authorize(db: Query, a: Actor, p: string) {
  const share = db.dialect === 'pg' ? sql` FOR SHARE` : sql.empty()
  if (
    a.role === 'guest' ||
    !(await db.one(sql`
    SELECT 1 FROM workspace_members w JOIN auth_sessions s ON w.user_id=s.user_id
    WHERE w.workspace_id=${a.workspaceId} AND w.user_id=${a.user.id} AND w.role=${a.role}
    AND s.device_id=${a.deviceId} AND s.expires_at>${now()}${share}`))
  )
    fail(403, 'forbidden')
  if (
    p &&
    !(await db.one(sql`SELECT 1 FROM projects WHERE id=${p}
    AND workspace_id=${a.workspaceId} AND archived_at IS NULL${share}`))
  )
    fail(404, 'project_not_found')
}

// Serialize local retries so one send generates one guard notice. The message
// primary key also binds the step across processes, restarts and room changes.
const pending = new Map<string, Promise<Result>>()

export async function postMessage(
  ctx: Context,
  a: Actor,
  p: string,
  step: string,
  args: Args,
  input: Input
): Promise<Result> {
  const data = request.parse(args)
  if (scrub(data.text) !== data.text)
    return { refused: true, answer: { text: '인증 정보가 포함된 것 같아 보내지 않았어요.' } }
  const refs = {
    subject: AssistantSubject.optional().parse(input.subject),
    last: AssistantLink.optional().parse(input.last)
  }
  const id = 'post-' + digest(JSON.stringify([a.workspaceId, a.user.id, Id.parse(step)]))
  const run = () => deliver(ctx, a, p, id, data, refs)
  const work = (pending.get(id) ?? Promise.resolve()).then(run, run)
  pending.set(id, work)
  try {
    return await work
  } finally {
    if (pending.get(id) === work) pending.delete(id)
  }
}

async function deliver(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  args: Args,
  input: Input
): Promise<Result> {
  await authorize(ctx.db, a, p)
  const target = await resolve(ctx.db, a, p, args, input)
  if (!target)
    return {
      refused: true,
      answer: {
        text: args.reply
          ? '답글을 보낼 스레드를 열어 주세요.'
          : '메시지를 보낼 채널을 하나만 열어 주세요.'
      }
    }
  const { channelId, parentMessageId } = target
  const clientMsgId = digest(JSON.stringify([id, p, target]))
  const prior = await ctx.db.one<{ client: string }>(
    sql`SELECT client_msg_id AS client FROM messages WHERE id=${id}`
  )
  if (prior && prior.client !== clientMsgId) fail(409, 'idempotency_conflict')
  if (!prior)
    await ctx.security.guard(a, {
      tier: 1,
      action: 'channel.post',
      projectId: p || undefined,
      label: args.reply ? '스레드에 답글 보내기' : '채널에 메시지 보내기',
      payload: {
        channelId,
        parentMessageId: parentMessageId ?? null,
        clientMsgId,
        contentHash: digest(args.text)
      }
    })
  const { row, inserted } = await ctx.db.transaction(async (tx) => {
    const room = await getChannel(tx, a, channelId, true)
    await authorize(tx, a, p)
    const current = await resolve(tx, a, p, args, input)
    if (
      !current ||
      current.channelId !== channelId ||
      current.joinedAt !== target.joinedAt ||
      current.parentMessageId !== parentMessageId
    )
      fail(409, 'channel_changed')
    const saved = await sendAssistantMessage(
      tx,
      a,
      room,
      { contentMd: args.text, clientMsgId, parentMessageId },
      id
    )
    if (
      saved.row.contentMd !== args.text ||
      saved.row.authorType !== 'aibo' ||
      saved.row.parentMessageId !== (parentMessageId ?? null)
    )
      fail(409, 'message_changed')
    return saved
  })
  if (inserted) await announce(ctx, a, { type: 'channel:message', channelId, message: row })
  return {
    answer: {
      text: args.reply ? '스레드에 답글을 남겼어요.' : '채널에 메시지를 보냈어요.',
      links: [{ kind: 'thread', id: row.id, label: args.reply ? '답글 보기' : '메시지 보기' }],
      reveal: true,
      target: { tabId: 'channels', channelId, blockId: row.id }
    }
  }
}
