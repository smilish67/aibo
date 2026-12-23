import { AssistantLink, AssistantSubject, Id, Label } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { digest, now } from '../security/identity.ts'
import { listAssistantChannels } from '../work/channel-service.ts'
import { dropStaged, safeName, stageFile } from '../work/attachments.ts'
import { announce, bodyText, getChannel, visible } from '../work/common.ts'
import { sendAssistantMessage } from '../work/messages.ts'
import type { Answer } from './answer.ts'
import { scrub } from '../secrets.ts'

const request = z.strictObject({
  channel: Label.optional(),
  reply: z.boolean().optional(),
  /** The one message that is answered, by its id. */
  replyTo: Id.optional(),
  text: bodyText
})
/** A file that goes along, however it is kept. */
export type Enclosed = { name: string; read: () => Promise<Buffer | undefined> }
type Args = z.infer<typeof request>
type Input = {
  subject?: AssistantSubject
  last?: AssistantLink
  /** The channels of the whole workspace count too, not only those of the project. */
  wide?: boolean
}
type Result = { answer: Answer; refused?: boolean; facts?: unknown }
const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase()

// A channel name is a selector, never an ID or a substring search. Only the
// host's foreground subject or single recent link can identify a thread.
async function resolve(
  db: Query,
  a: Actor,
  p: string,
  args: Omit<Args, 'text'>,
  { subject, last, wide }: Input
) {
  const foreground = subject?.kind === 'channel' || subject?.kind === 'thread' ? subject : undefined
  const ref = foreground ?? last
  const rooms = await listAssistantChannels(db, a, p || undefined)
  const named = args.channel && normalize(args.channel.replace(/^\s*#/, ''))
  const matches = named ? rooms.filter((c) => normalize(c.name) === named) : []
  if (p && wide && (args.replyTo || (named && !matches.length))) {
    const common = await listAssistantChannels(db, a)
    rooms.push(...common)
    if (named) matches.push(...common.filter((c) => normalize(c.name) === named))
  }
  if (args.channel && matches.length !== 1) return
  if (args.reply && ref?.kind !== 'thread') return

  const answered = args.replyTo ?? (ref?.kind === 'thread' ? ref.id : undefined)
  const thread =
    answered && (args.replyTo || !named || args.reply || foreground)
      ? await db.one<{ channel: string; root: string }>(sql`
        SELECT m.channel_id AS channel,r.id AS root FROM messages m
        JOIN channels c ON c.id=m.channel_id
        JOIN messages r ON r.id=coalesce(m.parent_message_id,m.id) AND r.channel_id=m.channel_id
        WHERE m.id=${answered} AND ${visible(a)} AND c.archived_at IS NULL
        AND m.deleted_at IS NULL AND r.deleted_at IS NULL AND r.parent_message_id IS NULL`)
      : undefined
  if (args.replyTo && !thread) return
  const referenced = !args.replyTo && ref?.kind === 'channel' ? ref.id : thread?.channel
  const room = matches[0] ?? rooms.find((c) => c.id === referenced)
  const reply = args.reply || !!args.replyTo
  if (!room || (reply && thread?.channel !== room.id)) return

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
  if (joinedAt && !named && !foreground && !args.replyTo) return
  return {
    room,
    channelId: room.id,
    projectId: room.projectId,
    joinedAt,
    parentMessageId: reply ? thread?.root : undefined,
    // Whoever is answered in the middle of a thread is quoted.
    replyToId: args.replyTo && args.replyTo !== thread?.root ? args.replyTo : undefined
  }
}

/** The room a message like this would go to. */
export const roomFor = async (
  ctx: Context,
  a: Actor,
  p: string,
  args: Omit<Args, 'text'>,
  input: Input
) => (await resolve(ctx.db, a, p, args, input))?.room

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
  input: Input & { enclosed?: Enclosed[] }
): Promise<Result> {
  const data = request.parse(args)
  if (scrub(data.text) !== data.text)
    return {
      refused: true,
      answer: { text: tr("This seems to contain credentials, so I didn't send it.") }
    }
  const refs = {
    subject: AssistantSubject.optional().parse(input.subject),
    last: AssistantLink.optional().parse(input.last),
    wide: input.wide
  }
  const id = 'post-' + digest(JSON.stringify([a.workspaceId, a.user.id, Id.parse(step)]))
  const run = () => deliver(ctx, a, p, id, data, refs, input.enclosed)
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
  input: Input,
  enclosed: Enclosed[] = []
): Promise<Result> {
  await authorize(ctx.db, a, p)
  const target = await resolve(ctx.db, a, p, args, input)
  const replying = args.reply || !!args.replyTo
  if (!target)
    return {
      refused: true,
      answer: {
        text: replying
          ? tr('Open the thread to reply in.')
          : tr('Open the one channel to send the message to.')
      }
    }
  const { channelId, parentMessageId, replyToId, projectId, joinedAt } = target
  const grant = { joinedAt }
  const clientMsgId = digest(
    JSON.stringify([id, p, { channelId, ...grant, parentMessageId, replyToId }])
  )
  const prior = await ctx.db.one<{ client: string }>(
    sql`SELECT client_msg_id AS client FROM messages WHERE id=${id}`
  )
  if (prior && prior.client !== clientMsgId) fail(409, 'idempotency_conflict')
  if (prior) {
    const sent = await ctx.db.rows<{ filename: string }>(
      sql`SELECT filename FROM attachments WHERE message_id=${id}`
    )
    const names = (files: string[]) => JSON.stringify(files.map(safeName).sort())
    if (names(sent.map((f) => f.filename)) !== names(enclosed.map((f) => f.name)))
      fail(409, 'idempotency_conflict')
  }
  if (!prior)
    await ctx.security.guard(a, {
      tier: 1,
      action: 'channel.post',
      projectId: p || undefined,
      label: replying ? tr('Reply in the thread') : tr('Send a message to the channel'),
      payload: {
        channelId,
        parentMessageId: parentMessageId ?? null,
        clientMsgId,
        contentHash: digest(args.text)
      }
    })
  // A second try finds the files where the first one laid them.
  const attachmentIds = prior
    ? (await ctx.db.rows<{ id: string }>(sql`SELECT id FROM attachments WHERE message_id=${id}`)).map(
        (file) => file.id
      )
    : []
  const drop = async () => {
    if (!prior) for (const id of attachmentIds) await dropStaged(ctx, a, channelId, id)
  }
  const { row, inserted } = await attach().catch(async (error) => {
    await drop().catch(() => {})
    throw error
  })
  async function attach() {
    if (!prior) {
      const files: { name: string; data: Buffer }[] = []
      for (const file of enclosed)
        files.push({ name: file.name, data: (await file.read()) ?? fail(404, 'file_not_found') })
      const place = { id: channelId, projectId: projectId ?? null }
      for (const { name, data } of files)
        attachmentIds.push((await stageFile(ctx, a, place, name, data)).id)
    }
    return ctx.db.transaction(store)
  }
  async function store(tx: Query) {
    const room = await getChannel(tx, a, channelId, true)
    await authorize(tx, a, p)
    const current = await resolve(tx, a, p, args, input)
    if (
      !current ||
      current.channelId !== channelId ||
      current.joinedAt !== joinedAt ||
      current.parentMessageId !== parentMessageId ||
      current.replyToId !== replyToId
    )
      fail(409, 'channel_changed')
    const saved = await sendAssistantMessage(
      tx,
      a,
      room,
      { contentMd: args.text, clientMsgId, parentMessageId, replyToId, attachmentIds },
      id
    )
    if (
      saved.row.contentMd !== args.text ||
      saved.row.authorType !== 'aibo' ||
      saved.row.parentMessageId !== (parentMessageId ?? null)
    )
      fail(409, 'message_changed')
    return saved
  }
  if (inserted) await announce(ctx, a, { type: 'channel:message', channelId, message: row })
  return {
    answer: {
      text: replying ? tr('Replied in the thread.') : tr('Sent the message to the channel.'),
      links: [{ kind: 'thread', id: row.id, label: replying ? tr('See reply') : tr('See message') }],
      reveal: true,
      target: { tabId: 'channels', channelId, blockId: row.id }
    },
    facts: { id: row.id }
  }
}
