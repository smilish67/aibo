import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { z } from 'zod'
import type { PlanetEvent, PlanetList, PlanetPage, PlanetSession } from '../../shared/activity'

const open = z.strictObject({
  connection: z.uuid(),
  port: z.int().min(1024).max(65535),
  approved: z.literal(true),
  titles: z.boolean()
})
const end = z.strictObject({ connection: z.uuid() })
const page = end.extend({ id: z.uuid(), before: z.boolean() })
const cap = 12 * 1024 * 1024
const unreachable =
  'Planetarium에 연결하지 못했어요. 이 PC에서 실행 중인지, 포트가 맞는지 확인해 주세요.'
const expired = '연결 시간이 지났어요. Planetarium을 다시 연결해 주세요.'
const malformed = 'Planetarium 기록 형식을 읽을 수 없어요.'
const failed = '요청한 구간을 가져오지 못했어요. 연결을 다시 확인해 주세요.'
const agents = new Set(['Codex', 'Claude', 'OpenCode'])
const limit = 500
export type ReadPlanet = (port: number, path: string, signal: AbortSignal) => Promise<unknown>

/** Direct loopback GET without cookies, proxy, redirects, browser navigation or auth headers. */
export const planetReader =
  (send: typeof request = request): ReadPlanet =>
  (port, path, signal) =>
    new Promise((resolve, reject) => {
      const req = send(
        {
          hostname: '127.0.0.1',
          port,
          path,
          method: 'GET',
          agent: false,
          signal,
          headers: {
            Accept: 'application/json',
            'Accept-Encoding': 'identity',
            Connection: 'close'
          }
        },
        (res) => {
          let stopped = false
          const wrong = () => {
            if (stopped) return
            stopped = true
            res.destroy()
            reject(new Error(unreachable))
          }
          res.on('error', wrong)
          res.once('aborted', wrong)
          if (
            res.statusCode !== 200 ||
            !/^application\/json(\s*;|$)/i.test(res.headers['content-type'] ?? '') ||
            Number(res.headers['content-length'] ?? 0) > cap
          )
            return wrong()
          let size = 0
          const parts: Buffer[] = []
          res.on('data', (chunk: Buffer) => {
            if (stopped) return
            size += chunk.length
            if (size > cap) return wrong()
            parts.push(chunk)
          })
          res.on('end', () => {
            if (stopped) return
            try {
              resolve(JSON.parse(Buffer.concat(parts, size).toString('utf8')))
            } catch {
              wrong()
            }
          })
        }
      )
      req.on('error', () => reject(new Error(unreachable)))
      req.end()
    })

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}
function timestamp(value: unknown) {
  if (typeof value !== 'string' || value.length > 50 || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value))
    return
  const at = Date.parse(value)
  return Number.isFinite(at) && at > 0 ? at : undefined
}
const count = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
function title(value: unknown) {
  if (typeof value !== 'string') return
  const text = value
    .substring(0, 256)
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim()
  if (
    /(?:https?:\/\/|Bearer\s+|token\s*[:=]|password\s*[:=]|[a-z0-9_-]{32}|(?:sk-|gh[pousr]_|AIza)[a-z0-9_-]{10}|@[\w.-]+\.\w+|[A-Z]:\\|\/(?:home|Users)\/)/i.test(
      text
    )
  )
    return
  return Array.from(text).slice(0, 90).join('') || undefined
}

function action(value: unknown) {
  if (typeof value !== 'string') return '도구 사용'
  const label = value.slice(0, 160)
  if (/(?:web|search|browse)/i.test(label)) return '검색과 탐색'
  if (/(?:patch|write|edit)/i.test(label)) return '변경 도구'
  if (/(?:read|list|grep|glob)/i.test(label)) return '조회 도구'
  if (/(?:agent|delegate|collab)/i.test(label)) return '협업 도구'
  if (/(?:exec|terminal|bash)/i.test(label)) return '실행 도구'
  return '도구 사용'
}

type Cursor = { key: string; at: string }
type Ticket = { sid: string; cursor?: Cursor }
type Connection = {
  id: string
  port: number
  tickets: Map<string, Ticket>
  cancel: AbortController
  expiry: NodeJS.Timeout
  reading?: AbortController
}

export class Planetarium {
  private session?: Connection
  constructor(private readonly read: ReadPlanet = planetReader()) {}
  close() {
    const current = this.session
    if (!current) return
    this.session = undefined
    clearTimeout(current.expiry)
    current.cancel.abort()
    current.tickets.clear()
  }

  private async start(input: z.infer<typeof open>): Promise<PlanetList> {
    this.close()
    const expiry = setTimeout(() => this.close(), 10 * 60 * 1000)
    expiry.unref()
    const connection: Connection = {
      id: input.connection,
      port: input.port,
      tickets: new Map(),
      cancel: new AbortController(),
      expiry
    }
    this.session = connection
    try {
      const signal = AbortSignal.any([connection.cancel.signal, AbortSignal.timeout(9000)])
      const data = object(await this.read(input.port, '/api/overview', signal))
      if (signal.aborted || this.session !== connection) throw new Error()
      if (!Array.isArray(data.sessions)) throw new Error(malformed)
      const sessions: PlanetSession[] = []
      const seen = new Set<string>()
      for (const candidate of data.sessions) {
        const s = object(candidate)
        const { agent, sid } = s
        const last = timestamp(s.last) ?? timestamp(s.stamp)
        if (
          !last ||
          typeof agent !== 'string' ||
          !agents.has(agent) ||
          typeof sid !== 'string' ||
          !sid.startsWith(agent + '/') ||
          sid.length > 512 ||
          /[\p{Cc}\p{Cf}]/u.test(sid) ||
          seen.has(sid)
        )
          continue
        seen.add(sid)
        const id = randomUUID()
        connection.tickets.set(id, { sid })
        sessions.push({
          id,
          agent,
          last,
          first: timestamp(s.first),
          events: count(s.n),
          tools: count(s.tools),
          ...(input.titles && { title: title(s.title) })
        })
        if (sessions.length === limit) break
      }
      if (data.sessions.length && !sessions.length) throw new Error(malformed)
      return { connection: connection.id, sessions, clipped: data.sessions.length > limit }
    } catch (error) {
      if (this.session === connection) this.close()
      throw new Error(
        error instanceof Error && error.message === malformed ? malformed : unreachable
      )
    }
  }

  private async details(input: z.infer<typeof page>): Promise<PlanetPage> {
    const c = this.session
    const ticket = c?.tickets.get(input.id)
    if (!c || c.id !== input.connection || !ticket) throw new Error(expired)
    const cursor = input.before ? ticket.cursor : undefined
    if (input.before && !cursor) throw new Error(failed)
    c.reading?.abort()
    const reading = (c.reading = new AbortController())
    const signal = AbortSignal.any([c.cancel.signal, reading.signal, AbortSignal.timeout(7000)])
    const query = new URLSearchParams({
      sid: ticket.sid,
      trail: cursor ? 'before' : 'latest',
      ...cursor
    })
    try {
      const result = object(await this.read(c.port, '/api/session?' + query, signal))
      if (
        this.session !== c ||
        signal.aborted ||
        !Array.isArray(result.events) ||
        result.events.length > 32
      )
        throw new Error()
      const events: PlanetEvent[] = []
      for (const item of result.events) {
        const data = object(item),
          at = timestamp(data.at)
        const type = data.kind === 'legacy' ? 'usage' : data.kind
        if (!at || (type !== 'tool' && type !== 'answer' && type !== 'request' && type !== 'usage'))
          continue
        const failed =
          typeof data.status === 'string' &&
          /실패|오류|중단|취소|시간 초과|error|failed|cancelled|timeout/i.test(data.status)
        events.push({ at, type, failed, ...(type === 'tool' && { action: action(data.label) }) })
      }
      const first = object(result.events[0])
      ticket.cursor =
        count(result.first) > 1 &&
        typeof first.key === 'string' &&
        first.key.length > 0 &&
        first.key.length <= 512 &&
        typeof first.at === 'string' &&
        timestamp(first.at) &&
        (!cursor || first.key !== cursor.key || first.at !== cursor.at)
          ? { key: first.key, at: first.at }
          : undefined
      return { events: events.reverse(), more: !!ticket.cursor }
    } catch {
      throw new Error(failed)
    } finally {
      if (c.reading === reading) c.reading = undefined
    }
  }

  async invoke(op: string, raw: unknown) {
    if (op === 'activity:planet-open') {
      const input = open.safeParse(raw)
      if (!input.success) throw new Error('로컬 포트와 연결 동의를 확인해 주세요.')
      return await this.start(input.data)
    }
    if (op === 'activity:planet-close') {
      const input = end.safeParse(raw)
      if (input.success && this.session?.id === input.data.connection) this.close()
      return true
    }
    if (op === 'activity:planet-page') {
      const input = page.safeParse(raw)
      if (!input.success) throw new Error(expired)
      return await this.details(input.data)
    }
    throw new Error('지원하지 않는 연결 요청이에요.')
  }
}
