import { randomBytes, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from '../db/connect.ts'
import { assistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'
import { scripts, standIn, type Asked } from './stand-in-endpoint.ts'

type Options = Parameters<typeof standIn>[1] & Pick<Parameters<typeof assistant>[0] & {}, 'patience'>
export type Step = [string, unknown]
export type Frame = {
  type: string
  id?: string
  title?: string
  detail?: string
  subject?: string
  result?: Result
  status?: number
}
type Result = { text: string; links?: { kind: string; id: string; label: string }[] }
export type Request = {
  id?: string
  /** What to do when the app asks whether something may be read. */
  decide?: (id: string) => unknown
  /** What to say when it asks anything else. */
  reply?: string
  /** What the person says, when the steps should not stand in their words. */
  said?: string
  /** Who asks, when it is not the owner. */
  cookie?: string
  [field: string]: unknown
}

const current = ({ messages }: Asked) =>
  messages.slice(messages.findLastIndex((message) => message.role === 'user'))

/** A server with a stand-in for its model, and someone signed in who asks Aibo there. */
export async function serverLive(t: TestContext, options?: Options) {
  const model = await standIn(t, options)
  const aibo = assistant({ patience: options?.patience })
  const app = await live(t, [installWork, installCharacters, installDesk, aibo])
  const { origin, project, p, w, base, owner, db } = app
  const access = base + '/assistant/read-access'

  async function ask(
    prompt: string | Step[],
    { id = randomUUID(), decide, reply, said, cookie = owner.cookie, ...more }: Request = {}
  ) {
    const before = model.asked.length
    if (said) scripts.set(said, prompt)
    const response = await fetch(origin + project + '/instructions', {
      method: 'POST',
      headers: {
        origin,
        cookie,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        id,
        projectId: p,
        blockIds: [],
        prompt: said ?? (typeof prompt === 'string' ? prompt : JSON.stringify(prompt)),
        ...more
      })
    })
    const frames: Frame[] = []
    const body =
      response.status === 200 ? response.body!.pipeThrough(new TextDecoderStream()) : undefined
    let rest = ''
    for await (const chunk of (body ?? []) as unknown as AsyncIterable<string>) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines.filter(Boolean)) {
        const frame = JSON.parse(line) as Frame
        frames.push(frame)
        if (frame.type === 'ask') {
          assert.ok(reply, 'nobody expected: ' + frame.title)
          await owner.api(base + '/assistant/asks/' + frame.id, 'POST', { answer: reply }, 204)
        }
        if (frame.type !== 'read-access') continue
        assert.ok(decide, 'nobody expected a question')
        await decide(frame.id!)
      }
    }
    const last = frames.at(-1)
    const subjects = frames.flatMap(({ type, subject }) => (type === 'read-access' ? [subject!] : []))
    return {
      // What goes wrong while the answer is on its way comes as the last line.
      status: last?.status ?? response.status,
      result: last?.result,
      questions: subjects.length,
      subjects,
      asks: frames.filter((frame) => frame.type === 'ask'),
      /** What the model was given for this request, without the conversation before it. */
      told: JSON.stringify(model.asked.slice(before).map(current))
    }
  }
  /** Answers a question of the app about reading. */
  const say = (decision: 'once' | 'allow' | 'skip') => (id: string) =>
    owner.api(access + '/' + id, 'POST', { decision })
  async function policy(category: 'channel' | 'file', value: 'ask' | 'allow' | 'deny') {
    const { binding } = await owner.api(access)
    await owner.api(access, 'PUT', { binding, category, policy: value })
  }
  async function room(name: string, kind: 'public' | 'private') {
    const channel = await owner.api(base + '/channels', 'POST', { name, kind, projectId: p })
    const path = base + '/channels/' + channel.id + '/messages'
    const send = (contentMd: string, parentMessageId?: string) =>
      owner.api(path, 'POST', { clientMsgId: randomUUID(), contentMd, parentMessageId })
    const leave = () =>
      db.rows(
        sql`DELETE FROM channel_members WHERE channel_id=${channel.id} AND user_id=${owner.userId}`
      )
    return { id: channel.id as string, path, send, leave }
  }
  async function member() {
    const response = await fetch(origin + '/api/auth/register', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: randomUUID() + '@example.invalid',
        password: randomBytes(18).toString('hex'),
        name: '지은'
      })
    })
    const cookie = response.headers.get('set-cookie')!.split(';')[0]
    const { user } = await response.json()
    await db.rows(
      sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${user.id},'member')`
    )
    const get = async (path: string) => (await fetch(origin + path, { headers: { cookie } })).json()
    return { id: user.id as string, cookie, get }
  }
  return { ...app, ...model, access, ask, say, policy, room, member }
}
