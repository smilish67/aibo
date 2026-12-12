import { createHash } from 'node:crypto'
import { z } from 'zod'
import { day, title } from '../tasks/schema'

export class SekaiError extends Error {}
const invalid = () => new SekaiError('세카이 개인 티켓 배열 형식을 확인해 주세요.')
export const maxBytes = 4 * 1024 * 1024
export const maxRows = 2000
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const fields = new Set([
  'id',
  'title',
  'state',
  'revision',
  'day',
  'due',
  'start',
  'end',
  'project',
  'remote',
  'remote_state',
  'remote_version',
  'remote_day',
  'priority',
  'plane_summary',
  'notes'
])
const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .or(z.literal(''))
const date = day.or(z.literal(''))
const link =
  /(?:[a-z][a-z0-9+.-]{0,30}:\/\/|(?:https?|ftp|file|data|mailto|javascript|tel|aibo):|\/\/|\\|www\.|[\p{L}\p{N}.-]+\.(?:[a-z]{2,63}|한국|회사|닷컴|서울)(?:\b|[/?#\s]|$)|\]\()/iu
const personal = z
  .object({
    id: z.guid().toLowerCase(),
    title: title
      .max(180)
      .refine(
        (s) =>
          s.length <= 180 &&
          !/[\p{Cs}\p{Cf}\p{Zl}\p{Zp}]/u.test(s) &&
          !link.test(s.normalize('NFKC'))
      ),
    revision: z.number().int().positive(),
    state: z.enum(['ready', 'doing', 'paused', 'done']),
    day: date,
    due: date,
    start: clock,
    end: clock
  })
  .refine((r) => (!r.start && !r.end) || (!!r.day && !!r.start && r.start < r.end))
export type Ticket = Omit<z.infer<typeof personal>, 'id'> & { requestId: string }
export type Collection = { tickets: Ticket[]; excluded: number }
const decode = new TextDecoder('utf-8', { fatal: true })

// The local API returns a flat array of SQLite rows, including private notes.
// Keep byte slices until scope is known. No reviver or generic object decoding
// that could materialize the notes, Plane descriptions or duplicate JSON keys.
export function readTickets(bytes: Buffer): Collection {
  if (bytes.length > maxBytes) throw new SekaiError('개인 티켓 자료는 4MB 이내로 나눠 주세요.')
  let i = bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191])) ? 3 : 0
  function peek() {
    while ([9, 10, 13, 32].includes(bytes[i])) i++
    return bytes[i]
  }
  function consume(byte: number) {
    if (peek() !== byte) throw invalid()
    i++
  }
  function scalar() {
    const next = peek()
    const start = i
    if (next === 34) {
      i++
      while (i < bytes.length) {
        const b = bytes[i++]
        if (b === 34) return bytes.subarray(start, i)
        if (b < 32) throw invalid()
        if (b === 92) {
          const ch = bytes[i++]
          if (ch === 117) {
            if (!/^[0-9a-fA-F]{4}$/.test(bytes.toString('latin1', i, i + 4))) throw invalid()
            i += 4
          } else if (![34, 47, 92, 98, 102, 110, 114, 116].includes(ch)) throw invalid()
        }
      }
      throw invalid()
    }
    while (i < bytes.length && ![9, 10, 13, 32, 44, 125].includes(bytes[i])) i++
    const out = bytes.subarray(start, i)
    if (out.length > 20 || !/^(?:-?(?:0|[1-9]\d*)|null|true|false)$/.test(out.toString('latin1')))
      throw invalid()
    return out
  }
  function parse(raw?: Buffer) {
    if (!raw) return undefined
    try {
      return JSON.parse(decode.decode(raw)) as unknown
    } catch {
      throw invalid()
    }
  }
  let count = 0
  const seen = new Set<string>(),
    duplicates = new Set<string>()
  const found: Ticket[] = []
  consume(91)
  while (peek() !== 93) {
    if (count > 0) consume(44)
    if (++count > maxRows) throw new SekaiError('개인 티켓은 한 번에 2,000개 이내로 나눠 주세요.')
    consume(123)
    const row = new Map<string, Buffer>()
    let known = true
    while (peek() !== 125) {
      if (row.size > 0) consume(44)
      const raw = scalar()
      if (raw.length > 100 || row.size >= 32) throw invalid()
      const key = parse(raw)
      if (typeof key !== 'string' || row.has(key)) throw invalid()
      if (!fields.has(key)) known = false
      consume(58)
      row.set(key, scalar())
    }
    consume(125)
    const ident = parse(row.get('id'))
    if (typeof ident !== 'string' || !z.guid().safeParse(ident).success) continue
    const requestId = 'sekai_' + digest(ident.toLowerCase())
    if (seen.has(requestId)) duplicates.add(requestId)
    seen.add(requestId)
    const blank = (key: string) => row.get(key)?.equals(Buffer.from('""'))
    if (
      !known ||
      !blank('project') ||
      !blank('remote') ||
      ['remote_state', 'remote_version', 'remote_day', 'priority', 'plane_summary'].some(
        (k) =>
          row.has(k) &&
          !blank(k) &&
          !(k === 'remote_day' && row.get(k)?.equals(Buffer.from('null')))
      )
    )
      continue
    const decoded = personal.safeParse({
      id: ident,
      title: parse(row.get('title')),
      state: parse(row.get('state')),
      revision: parse(row.get('revision')),
      day: parse(row.get('day')),
      due: parse(row.get('due')),
      start: parse(row.get('start')),
      end: parse(row.get('end'))
    })
    if (!decoded.success) continue
    const { id: _, ...data } = decoded.data
    found.push({ requestId, ...data })
  }
  consume(93)
  if (peek() !== undefined) throw invalid()
  const tickets = found.filter((t) => !duplicates.has(t.requestId))
  return { tickets, excluded: count - tickets.length }
}
