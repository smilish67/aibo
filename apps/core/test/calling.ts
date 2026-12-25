import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { Message, ServerEvent } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import type { withCalls } from '../src/work/calls.ts'
import type { Name } from '../src/work/names.ts'
import { serverLive, type Step } from './server-live.ts'
import { scripts } from './stand-in-endpoint.ts'

type Seen = Message & { editedAt?: string | null; clientMsgId?: string | null; replyCount: number }
/** A message as somebody finds it. */
export type Row = ReturnType<typeof withCalls<Seen>>[number] & { names?: Name[] }
type Kind = 'public' | 'private' | 'dm'
export type Room = { id: string; path: string }

export const soon = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** Looks again until it is there. */
export async function until<T>(look: () => T | Promise<T>, what = 'it never came') {
  for (let tries = 0; tries < 500; tries++) {
    const found = await look()
    if (found) return found as NonNullable<Exclude<T, false>>
    await soon(20)
  }
  return assert.fail(what)
}

/** A server where somebody works with a mate, and calls Aibo where they talk. */
export async function calling(t: TestContext, options?: Parameters<typeof serverLive>[1]) {
  const server = await serverLive(t, options)
  const { base, origin, db, ctx, p } = server
  /** What went to the screens, and to whom. */
  const events: { to: { userId?: string; channelId?: string }; event: ServerEvent }[] = []
  const { publish } = ctx.security
  ctx.security.publish = async (to, event) => {
    events.push({ to, event })
    return publish(to, event)
  }

  function person({ cookie, id }: { cookie: string; id: string }) {
    async function api(path: string, method = 'GET', body?: object, status = 200) {
      const response = await fetch(origin + base + path, {
        method,
        headers: { origin, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body)
      })
      const value = response.status === 204 ? undefined : await response.json()
      assert.equal(response.status, status, method + ' ' + path + ' ' + String(value?.code ?? ''))
      return value
    }
    const say = (room: Room, contentMd: string, parentMessageId?: string, more: object = {}) =>
      api(room.path, 'POST', {
        clientMsgId: randomUUID(),
        contentMd,
        parentMessageId,
        ...more
      }) as Promise<Row>
    return {
      id,
      cookie,
      api,
      say,
      /** Calls Aibo, which then does these steps. */
      call(room: Room, words: string, steps: Step[], parent?: string, more: object = {}) {
        scripts.set('@아이보 ' + words, steps)
        return say(room, '@아이보 ' + words, parent, more)
      },
      see: ({ id }: { id: string }) => api('/messages/' + id) as Promise<Row>,
      stop: ({ id, channelId }: Message, status = 204) =>
        api(`/channels/${channelId}/messages/${id}/answer`, 'DELETE', undefined, status),
      answer: (question: { type: string; id: string }, said: string, status?: number) =>
        question.type === 'ask'
          ? api('/assistant/asks/' + question.id, 'POST', { answer: said }, status ?? 204)
          : api('/assistant/read-access/' + question.id, 'POST', { decision: said }, status)
    }
  }
  const me = person({ cookie: server.owner.cookie, id: server.owner.userId })

  async function room(name: string, kind: Kind = 'public', more: object = {}): Promise<Room> {
    const input = { name, kind, projectId: p, ...more }
    const { id } = await me.api('/channels', 'POST', input)
    return { id, path: '/channels/' + id + '/messages' }
  }
  const enter = (room: Room, user: string) =>
    db.rows(
      sql`INSERT INTO channel_members(channel_id,user_id,joined_at)
        VALUES(${room.id},${user},${new Date().toISOString()})`
    )
  /** Everything Aibo said in answer to this message. */
  const answers = (to: { id: string }) =>
    db.rows<{ id: string; text: string; parent: string | null }>(
      sql`SELECT id,content_md AS text,parent_message_id AS parent FROM messages
        WHERE author_id='aibo' AND client_msg_id=${to.id} AND deleted_at IS NULL`
    )
  /** What stands there when Aibo is done with it, as the one who called finds it. */
  async function answered(message: Row, by = me) {
    await until(async () => !(await by.see(message)).answering, 'Aibo is still at it')
    // The sign goes a moment before the answer is there. On a busy machine that takes longer, and
    // where nothing may be said it has to stay away as long.
    for (let tries = 0; tries < 60; tries++) {
      await soon(25)
      const [row] = await answers(message)
      if (row) return by.see(row)
    }
  }
  /** The question that stands below it. */
  const question = (message: Row, by = me) =>
    until(async () => (await by.see(message)).answering?.question, 'nothing was asked')
  return { ...server, events, person, me, room, enter, answers, answered, question }
}
