import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  activityGroups,
  activityOps,
  describeActivity,
  elapsedLabel,
  isActivityOp,
  retentionDays,
  type ActivityEntry,
  type ActivityGroup,
  type ActivityHit,
  type ActivityInput,
  type ActivityPage,
  type ActivityPreferences,
  type ActivitySettingsInfo
} from '../../shared/activity'
import { Planetarium } from './planetarium'

const groups = Object.keys(activityGroups) as [ActivityGroup, ...ActivityGroup[]]
const group = z.enum(groups)
const prefsSchema = z.strictObject({
  enabled: z.boolean(),
  days: z.union(retentionDays.map((value) => z.literal(value))),
  excluded: z
    .array(group)
    .max(groups.length)
    .refine((a) => a.length === new Set(a).size),
  searchable: z.boolean()
})
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
const time = z.number().int().min(0).max(8_640_000_000_000_000)
const status = z.enum(['done', 'error'])
const recordInput = z.object({
  op: z.string().max(64),
  owner: id,
  at: time,
  duration: z
    .number()
    .finite()
    .min(0)
    .max(365 * 86400000),
  outcome: status,
  chatId: id.optional(),
  jobId: id.optional(),
  eventId: id.optional(),
  taskId: id.optional(),
  noteId: id.optional()
})
const query = z.string().trim().max(500)
const pageInput = z.strictObject({
  query: query.default(''),
  owner: id.optional(),
  group: group.optional(),
  outcome: status.optional(),
  from: time.optional(),
  until: time.optional(),
  hidden: z.boolean().default(false),
  cursor: z
    .string()
    .regex(/^\d{1,16}:\d{1,16}$/)
    .optional(),
  limit: z.int().min(1).max(100).default(40)
})
const reference = z.strictObject({ id: z.uuid(), hidden: z.boolean().default(false) })
const confirm = z.literal(true)
const maxEntries = 10000
const missing = '보관 기간이 지났거나 기록이 변경됐어요. 목록을 다시 열어 주세요.'
const unavailable = '활동 기록을 열지 못했어요. 아이보 데이터 폴더의 공간과 권한을 확인해 주세요.'
const invalid = '활동 기록 요청을 확인해 주세요.'
const sourceColumns = ['jobId', 'taskId', 'noteId', 'eventId', 'chatId'] as const
const defaults = (): ActivityPreferences => ({
  enabled: true,
  days: 30,
  excluded: [],
  searchable: true
})

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) throw new ActivityError(invalid)
  return result.data
}
class ActivityError extends Error {}

function rowValue(row: Record<string, unknown>): ActivityEntry {
  const { op, owner, at, duration, outcome, id, hidden } = row
  if (typeof op !== 'string' || !isActivityOp(op) || typeof id !== 'string')
    throw new ActivityError(unavailable)
  const links = Object.fromEntries(
    sourceColumns.filter((k) => row[k] != null).map((k) => [k, row[k]])
  )
  const entry = parse(recordInput, { op, owner, at, duration, outcome, ...links })
  return { ...entry, op, id, hidden: hidden === 1 }
}

const searchTime = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})
const describe = (entry: ActivityEntry): ActivityHit => {
  const { tool, title } = describeActivity(entry.op)
  return {
    id: entry.id,
    title,
    excerpt: [
      tool,
      entry.outcome === 'error' ? '오류' : '처리됨',
      searchTime.format(entry.at),
      elapsedLabel(entry.duration)
    ].join(' · ')
  }
}

/** The log stores fixed operation names, opaque links, timing and state. No IPC payloads. */
export class Activity {
  private db?: DatabaseSync
  private prefs = defaults()
  private warning?: string
  private closed = false
  private timer?: NodeJS.Timeout

  constructor(
    root: string,
    private readonly planet = new Planetarium()
  ) {
    try {
      const memory = root === ':memory:'
      const folder = join(root, 'activity')
      const file = join(folder, 'history.sqlite')
      if (!memory) {
        mkdirSync(folder, { recursive: true, mode: 0o700 })
        if (!lstatSync(folder).isDirectory()) throw new Error()
        const info = lstatSync(file, { throwIfNoEntry: false })
        if (info && (!info.isFile() || info.nlink > 1)) throw new Error()
      }
      const db = (this.db = new DatabaseSync(memory ? ':memory:' : file))
      db.exec(
        'PRAGMA busy_timeout=500;PRAGMA trusted_schema=OFF;PRAGMA secure_delete=ON;PRAGMA journal_mode=DELETE;' +
          'CREATE TABLE IF NOT EXISTS config (slot INTEGER PRIMARY KEY CHECK(slot=1),prefs TEXT NOT NULL);' +
          'CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL,at INTEGER NOT NULL,' +
          'op TEXT NOT NULL,owner TEXT NOT NULL,duration INTEGER NOT NULL,outcome TEXT NOT NULL,hidden INTEGER NOT NULL DEFAULT 0,' +
          'chatId TEXT,jobId TEXT,eventId TEXT,taskId TEXT,noteId TEXT);' +
          'CREATE INDEX IF NOT EXISTS activity_time ON events(at DESC,seq DESC);' +
          'CREATE INDEX IF NOT EXISTS activity_list ON events(hidden,at DESC,seq DESC);'
      )
      const stored = db.prepare('SELECT prefs FROM config WHERE slot=1').get()
      if (stored) this.prefs = prefsSchema.parse(JSON.parse(String(stored.prefs)))
      this.prune()
      this.timer = setInterval(() => {
        try {
          this.prune()
        } catch {
          this.warning = unavailable
        }
      }, 3600000)
      this.timer.unref()
    } catch {
      this.warning = unavailable
      this.prefs.enabled = false
      try {
        this.db?.close()
      } catch {}
      this.db = undefined
    }
  }

  private get store() {
    if (this.closed || !this.db) throw new ActivityError(unavailable)
    return this.db
  }

  private prune(days = this.prefs.days) {
    this.store.prepare('DELETE FROM events WHERE at<?').run(Date.now() - days * 86400000)
  }

  record(raw: ActivityInput): void {
    if (this.closed || !this.db || !this.prefs.enabled) return
    try {
      const parsed = recordInput.safeParse(raw)
      if (!parsed.success) return
      const r = parsed.data
      if (!isActivityOp(r.op) || this.prefs.excluded.includes(describeActivity(r.op).group)) return
      const now = Date.now()
      if (r.at < now - this.prefs.days * 86400000 || r.at > now + 60000) return
      this.db
        .prepare(
          'INSERT INTO events(id,at,op,owner,duration,outcome,chatId,jobId,eventId,taskId,noteId) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
        )
        .run(
          randomUUID(),
          r.at,
          r.op,
          r.owner,
          Math.round(r.duration),
          r.outcome,
          r.chatId ?? null,
          r.jobId ?? null,
          r.eventId ?? null,
          r.taskId ?? null,
          r.noteId ?? null
        )
      this.db
        .prepare(
          'DELETE FROM events WHERE seq <= (SELECT seq FROM events ORDER BY seq DESC LIMIT 1 OFFSET ?)'
        )
        .run(maxEntries)
    } catch {
      // A recording error must never make the original action appear to have failed.
      this.warning = unavailable
    }
  }

  private settings(): ActivitySettingsInfo {
    const counts = this.db
      ?.prepare('SELECT count(*) AS count,coalesce(sum(hidden),0) AS hidden FROM events')
      .get()
    return {
      prefs: structuredClone(this.prefs),
      count: Number(counts?.count ?? 0),
      hidden: Number(counts?.hidden ?? 0),
      ...(this.warning && { warning: this.warning })
    }
  }

  private save(prefs: ActivityPreferences) {
    const db = this.store
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('INSERT OR REPLACE INTO config VALUES(1,?)').run(JSON.stringify(prefs))
      this.prune(prefs.days)
      db.exec('COMMIT')
      this.prefs = prefs
      this.warning = undefined
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
    return this.settings()
  }

  private page(input: z.infer<typeof pageInput>): ActivityPage {
    const where = ['hidden=?']
    const args: (string | number)[] = [Number(input.hidden)]
    if (input.owner) {
      where.push('owner=?')
      args.push(input.owner)
    }
    if (input.from !== undefined) {
      where.push('at>=?')
      args.push(input.from)
    }
    if (input.until !== undefined) {
      where.push('at<?')
      args.push(input.until)
    }
    const words = input.query.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
    if (words.length || input.group || input.outcome) {
      const conditions: string[] = []
      for (const outcome of ['done', 'error']) {
        if (input.outcome && input.outcome !== outcome) continue
        const ops = activityOps.filter((op) => {
          const d = describeActivity(op)
          if (input.group && input.group !== d.group) return false
          const text = [
            d.tool,
            d.title,
            outcome === 'error' ? '오류 실패 확인 필요' : '완료 처리됨 성공'
          ]
            .join(' ')
            .toLowerCase()
          return words.every((word) => text.includes(word))
        })
        if (!ops.length) continue
        conditions.push('(outcome=? AND op IN (' + ops.map(() => '?').join(',') + '))')
        args.push(outcome, ...ops)
      }
      if (!conditions.length) return { ...this.settings(), entries: [], total: 0 }
      where.push('(' + conditions.join(' OR ') + ')')
    }
    const base = ' FROM events WHERE ' + where.join(' AND ')
    const total = Number(this.store.prepare('SELECT count(*) AS n' + base).get(...args)?.n ?? 0)
    if (input.cursor) args.push(...input.cursor.split(':').map(Number))
    const rows = this.store
      .prepare(
        'SELECT *' +
          base +
          (input.cursor ? ' AND (at,seq)<(?,?)' : '') +
          ' ORDER BY at DESC,seq DESC LIMIT ?'
      )
      .all(...args, input.limit + 1)
    const extra = rows.length > input.limit
    if (extra) rows.pop()
    const last = rows.at(-1)
    return {
      ...this.settings(),
      entries: rows.map(rowValue),
      total,
      ...(extra && last && { next: last.at + ':' + last.seq })
    }
  }

  private detail(ref: z.infer<typeof reference>) {
    const row = this.store
      .prepare('SELECT * FROM events WHERE id=? AND hidden=?')
      .get(ref.id, Number(ref.hidden))
    if (!row) throw new ActivityError(missing)
    const entry = rowValue(row)
    const link = sourceColumns.find((key) => entry[key])
    const related = link
      ? this.store
          .prepare(
            'SELECT * FROM events WHERE owner=? AND id<>? AND hidden=? AND ' +
              link +
              '=? ORDER BY at DESC,seq DESC LIMIT 6'
          )
          .all(entry.owner, entry.id, Number(entry.hidden), entry[link]!)
          .map(rowValue)
      : []
    return { entry, related }
  }

  async invoke(op: string, raw: unknown = {}): Promise<unknown> {
    if (this.closed) throw new ActivityError(unavailable)
    if (op.startsWith('activity:planet-')) return this.planet.invoke(op, raw)
    try {
      if (this.db) this.prune()
      switch (op) {
        case 'activity:settings':
          return this.settings()
        case 'activity:save':
          return this.save(
            parse(z.strictObject({ prefs: prefsSchema, approved: confirm }), raw).prefs
          )
        case 'activity:list':
          return this.page(parse(pageInput, raw))
        case 'activity:get':
          return this.detail(parse(reference, raw))
        case 'activity:search':
        case 'activity:summary': {
          if (!this.db || !this.prefs.searchable) return []
          const req =
            op === 'activity:summary'
              ? { query: '', limit: 5 }
              : parse(z.strictObject({ query, limit: z.int().min(1).max(100) }), raw)
          return this.page({ ...req, hidden: false }).entries.map(describe)
        }
        case 'activity:hide': {
          const r = parse(z.strictObject({ id: z.uuid(), hidden: z.boolean() }), raw)
          const result = this.store
            .prepare('UPDATE events SET hidden=? WHERE id=?')
            .run(Number(r.hidden), r.id)
          if (!result.changes) throw new ActivityError(missing)
          return true
        }
        case 'activity:delete': {
          const r = parse(z.strictObject({ id: z.uuid(), approved: confirm }), raw)
          if (!this.store.prepare('DELETE FROM events WHERE id=?').run(r.id).changes)
            throw new ActivityError(missing)
          return true
        }
        case 'activity:clear': {
          const r = parse(
            z.strictObject({ scope: z.enum(['all', 'hidden']), approved: confirm }),
            raw
          )
          this.store.exec('DELETE FROM events' + (r.scope === 'hidden' ? ' WHERE hidden=1' : ''))
          return this.settings()
        }
        default:
          throw new ActivityError(invalid)
      }
    } catch (error) {
      if (error instanceof ActivityError) throw error
      throw new ActivityError(unavailable)
    }
  }

  release() {
    this.planet.close()
  }

  close() {
    if (this.closed) return
    this.closed = true
    clearInterval(this.timer)
    this.release()
    try {
      this.db?.close()
    } catch {}
  }
}
