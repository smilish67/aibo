import { AssistantSubject, Id, Label, type AssistantLink } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { digest, now } from '../security/identity.ts'
import { assistantChannels } from '../work/channel-service.ts'
import { dropStaged, safeName, stageFile } from '../work/attachments.ts'
import { announce, bodyText, getChannel, visible } from '../work/common.ts'
import { sendAssistantMessage } from '../work/messages.ts'
import { scrub } from '../secrets.ts'

const request = z.strictObject({
  channel: Label.optional(),
  /** The one message that is answered, by its id. */
  replyTo: Id.optional(),
  text: bodyText
})
/** A file that goes along, however it is kept. */
export type Enclosed = { name: string; read: () => Promise<Buffer | undefined> }
type Args = z.infer<typeof request>
type Place = Pick<Args, 'channel' | 'replyTo'>
type Input = {
  /** What the person has open. */
  subject?: AssistantSubject
  enclosed?: Enclosed[]
}
type Result = { refused: string } | { id: string; link: AssistantLink }
const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase()

/** Where a message goes: to the message it answers, to the channel that was named, or else to the
 * conversation that is open. A name is never an id or a part of a name, and nothing is guessed. */
async function resolve(
  db: Query,
  a: Actor,
  p: string,
  { channel, replyTo }: Place,
  open?: AssistantSubject
) {
  const subject = open?.kind === 'channel' || open?.kind === 'thread' ? open : undefined
  const rooms = await assistantChannels(db, a, p)
  const name = channel && normalize(channel.replace(/^\s*#/, ''))
  const alike = rooms.filter((c) => normalize(c.name) === name)
  // A channel of the project comes before one of the whole workspace with the same name.
  const own = alike.filter((c) => c.projectId)
  const [named, another] = own.length ? own : alike
  if (channel && (!named || another)) return

  const answered = replyTo ?? (!channel && subject?.kind === 'thread' ? subject.id : undefined)
  const thread = answered
    ? await db.one<{ channel: string; root: string }>(sql`
        SELECT m.channel_id AS channel,r.id AS root FROM messages m
        JOIN channels c ON c.id=m.channel_id
        JOIN messages r ON r.id=coalesce(m.parent_message_id,m.id) AND r.channel_id=m.channel_id
        WHERE m.id=${answered} AND ${visible(a)} AND c.archived_at IS NULL
        AND m.deleted_at IS NULL AND r.deleted_at IS NULL AND r.parent_message_id IS NULL`)
    : undefined
  if (answered && !thread) return
  const opened = subject?.kind === 'channel' ? subject.id : replyTo ? undefined : thread?.channel
  const room = named ?? rooms.find((c) => c.id === (thread?.channel ?? opened))
  if (!room || (thread && thread.channel !== room.id)) return

  const grant =
    room.kind === 'public'
      ? null
      : await db.one<{ joined: string }>(sql`
    SELECT joined_at AS joined FROM channel_members WHERE channel_id=${room.id} AND user_id=${a.user.id}`)
  if (grant === undefined) return
  const joinedAt = grant?.joined ?? null
  // Whoever left a private channel and came back does not write in it from the older view.
  if (subject && opened === room.id && subject.joinedAt !== joinedAt) return
  return {
    room,
    channelId: room.id,
    projectId: room.projectId,
    joinedAt,
    parentMessageId: thread?.root,
    // Whoever is answered in the middle of a thread is quoted.
    replyToId: replyTo && replyTo !== thread?.root ? replyTo : undefined
  }
}

/** The room a message like this would go to. */
export const roomFor = async (
  ctx: Context,
  a: Actor,
  p: string,
  place: Place,
  subject?: AssistantSubject
) => (await resolve(ctx.db, a, p, place, subject))?.room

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
  { subject, enclosed }: Input = {}
): Promise<Result> {
  const data = request.parse(args)
  if (scrub(data.text) !== data.text)
    return { refused: 'The text seems to hold a credential, so it was not sent.' }
  const open = AssistantSubject.optional().parse(subject)
  const id = 'post-' + digest(JSON.stringify([a.workspaceId, a.user.id, Id.parse(step)]))
  const run = () => deliver(ctx, a, p, id, data, open, enclosed)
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
  open?: AssistantSubject,
  enclosed: Enclosed[] = []
): Promise<Result> {
  await authorize(ctx.db, a, p)
  const target = await resolve(ctx.db, a, p, args, open)
  if (!target)
    return {
      refused: args.replyTo
        ? 'There is no message with this id that can be answered there.'
        : args.channel
          ? 'There is not exactly one channel of that name.'
          : 'No conversation is open. Give the name of the channel.'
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
      label: parentMessageId ? tr('Reply in the thread') : tr('Send a message to the channel'),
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
    const current = await resolve(tx, a, p, args, open)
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
    id: row.id,
    link: { kind: 'thread', id: row.id, label: parentMessageId ? tr('See reply') : tr('See message') }
  }
}
