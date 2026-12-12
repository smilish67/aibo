import { createHash, randomUUID } from 'node:crypto'
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  KNOWLEDGE_BODY,
  KNOWLEDGE_TITLE,
  newDraft,
  noteKinds,
  noteStates,
  type LocalNote,
  type NoteCard,
  type NoteDraft,
  type NoteHit,
  type NoteList,
  type NoteRevision
} from '../../shared/knowledge'
import { sliceAtCodeUnitLimit as clip } from '../../shared/text/surrogate-safe-text-slice'

const stale =
  '다른 창에서 노트가 변경됐어요. 내 글을 복사하거나 새 노트로 보관한 뒤 최신 버전을 열어 주세요.'
const missing = '노트를 찾을 수 없어요. 서재 목록을 새로 고쳐 주세요.'
const label = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value))
    .transform((value) => value.trim().normalize('NFC'))
const prose = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]/u.test(value))
    .transform((value) => value.replace(/\r\n?/g, '\n'))
const title = label(KNOWLEDGE_TITLE).refine((value) => !!value)
const body = prose(KNOWLEDGE_BODY).refine((value) => !!value.trim())
const uuid = z.string().uuid()
const revision = z.number().int().positive().safe()
const draft = z
  .object({
    title,
    body,
    project: label(70),
    kind: z.enum(['note', 'decision', 'evidence', 'memory', 'bookmark']),
    state: z.enum(['unsure', 'observed', 'inferred', 'confirmed']),
    source: prose(3000),
    reason: prose(3000),
    private: z.boolean(),
    pinned: z.boolean()
  })
  .strict()
const identity = z.object({ id: uuid })
const ref = identity.extend({ revision })
const save = z.object({ draft, id: uuid.optional(), revision: revision.optional() }).strict()
const brief = z
  .object({ title, body, approved: z.literal(true), requestId: uuid.optional() })
  .strict()
const query = z.object({
  query: label(500).default(''),
  limit: z.number().int().min(1).max(100).default(30)
})
const listing = query.extend({
  project: label(70).optional(),
  kind: z.enum(['note', 'decision', 'evidence', 'memory', 'bookmark']).optional(),
  trash: z.boolean().default(false),
  pinned: z.boolean().default(false),
  offset: z.number().int().min(0).max(3000).default(0)
})

function checkDraft(note: NoteDraft) {
  if (note.kind === 'decision' && !note.reason.trim())
    throw Error('결정한 이유를 한 줄 이상 적어 주세요.')
  if ((note.kind === 'evidence' || note.kind === 'bookmark') && !note.source.trim())
    throw Error('어디에서 확인한 자료인지 출처를 적어 주세요.')
}
const compact = (value: string) => value.replace(/\s+/g, ' ').trim()
const normalize = (value: string) => value.normalize('NFC').toLowerCase()
function searchText(note: NoteDraft) {
  return normalize(
    compact(
      [
        note.title,
        note.project,
        noteKinds[note.kind],
        noteStates[note.state],
        note.body,
        note.source,
        note.reason
      ].join('\n')
    )
  )
}
export function excerptOf(text: string, term = '') {
  const line = compact(text)
  let i = term ? normalize(line).indexOf(normalize(term)) : -1
  if (i < 50) i = 0
  else i -= 32
  if (/[\udc00-\udfff]/.test(line.charAt(i))) i++
  const piece = clip(line.slice(i), 155)
  return (i ? '…' : '') + piece + (line.length > i + piece.length ? '…' : '')
}
function hit(note: LocalNote): NoteHit {
  return {
    id: note.id,
    title: note.title,
    excerpt: '[' + noteKinds[note.kind] + ' · ' + noteStates[note.state] + '] ' + note.excerpt
  }
}
function card({ body: _body, reason: _reason, source: _source, ...meta }: LocalNote): NoteCard {
  return meta
}
function payload({
  title,
  body,
  project,
  kind,
  state,
  source,
  reason,
  pinned,
  private: privateNote
}: NoteDraft): NoteDraft {
  return { title, body, project, kind, state, source, reason, pinned, private: privateNote }
}
type Row = Record<string, unknown>
function decode(row: Row, term = ''): LocalNote {
  const note = draft.parse(JSON.parse(String(row.data)))
  const text =
    [note.body, note.source, note.reason].find((part) => term && normalize(part).includes(term)) ||
    note.body
  return {
    ...note,
    id: String(row.id),
    revision: Number(row.version),
    created: Number(row.created),
    updated: Number(row.updated),
    trashed: !!row.trash,
    excerpt: excerptOf(text, term)
  }
}

const fields =
  'SELECT n.id,n.created,n.trash,v.version,v.updated,v.data FROM notes n JOIN versions v ON n.id=v.note '
const current = fields + 'AND n.revision=v.version '
const schema = [
  'PRAGMA foreign_keys=ON',
  'PRAGMA trusted_schema=OFF',
  'PRAGMA busy_timeout=3000',
  'PRAGMA secure_delete=ON',
  'PRAGMA synchronous=FULL',
  'PRAGMA temp_store=MEMORY',
  'CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, created INTEGER NOT NULL, trash INTEGER NOT NULL, project TEXT NOT NULL, kind TEXT NOT NULL, pinned INTEGER NOT NULL, private INTEGER NOT NULL, terms TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS versions(note TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, version INTEGER NOT NULL, updated INTEGER NOT NULL, data TEXT NOT NULL,PRIMARY KEY(note,version)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS receipts(requestId TEXT PRIMARY KEY, note TEXT NOT NULL, digest TEXT NOT NULL)'
].join(';\n')

/** Only local notes are indexed here. No Makara response or access token is stored. */
export class Notebook {
  private readonly db: DatabaseSync
  constructor(root: string) {
    const base = resolve(root)
    mkdirSync(base, { recursive: true, mode: 0o700 })
    if (!lstatSync(base).isDirectory()) throw Error('서재를 열 실제 폴더를 확인해 주세요.')
    const file = join(realpathSync.native(base), 'knowledge.sqlite')
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const stat = lstatSync(file + suffix, { throwIfNoEntry: false })
      if (stat && (!stat.isFile() || stat.nlink !== 1))
        throw Error('안전한 서재 저장소를 열 수 없어요.')
      if (!stat && !suffix) closeSync(openSync(file, 'wx', 0o600))
    }
    this.db = new DatabaseSync(file, { allowExtension: false })
    try {
      this.db.exec(schema)
      const size = Number(this.db.prepare('PRAGMA page_size').get()?.page_size)
      this.db.exec('PRAGMA max_page_count=' + Math.floor((256 * 1024 * 1024) / size))
    } catch (error) {
      this.db.close()
      throw error
    }
  }
  close() {
    this.db.close()
  }

  private tx<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = work()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  private read(id: string, version?: number): LocalNote {
    const row =
      version === undefined
        ? this.db.prepare(current + ' WHERE n.id=?').get(id)
        : this.db.prepare(fields + ' WHERE n.id=? AND v.version=?').get(id, version)
    if (!row) throw Error(missing)
    return decode(row)
  }

  private checked(input: { id: string; revision: number }, trash = false): LocalNote {
    const note = this.read(input.id)
    if (note.revision !== input.revision || note.trashed !== trash) throw Error(stale)
    return note
  }

  private write(note: NoteDraft, previous?: LocalNote, trash = false): LocalNote {
    checkDraft(note)
    const id = previous?.id ?? randomUUID()
    if (
      !previous &&
      Number(this.db.prepare('SELECT count(*) AS count FROM notes').get()?.count) >= 3000
    )
      throw Error('서재가 가득 찼어요. 휴지통을 정리한 뒤 다시 시도해 주세요.')
    const rev = (previous?.revision ?? 0) + 1
    if (rev > 500 && !trash && !previous?.trashed)
      throw Error('버전 500개를 보관 중이에요. 새 노트로 저장해 주세요.')
    const now = Date.now()
    const data = JSON.stringify(payload(note))
    this.db
      .prepare(
        'INSERT INTO notes(id,revision,created,trash,project,kind,pinned,private,terms) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,trash=excluded.trash,project=excluded.project,kind=excluded.kind,pinned=excluded.pinned,private=excluded.private,terms=excluded.terms'
      )
      .run(
        id,
        rev,
        previous?.created ?? now,
        +trash,
        note.project,
        note.kind,
        +note.pinned,
        +note.private,
        searchText(note)
      )
    this.db
      .prepare('INSERT INTO versions(note,version,updated,data) VALUES(?,?,?,?)')
      .run(id, rev, now, data)
    return this.read(id)
  }

  private createBrief(data: unknown) {
    const input = brief.parse(data)
    const digest = createHash('sha256')
      .update(JSON.stringify([input.title, input.body]))
      .digest('hex')
    if (input.requestId) {
      const saved = this.db
        .prepare('SELECT note,digest FROM receipts WHERE requestId=?')
        .get(input.requestId)
      if (saved) {
        if (saved.digest !== digest) throw Error('같은 요청 번호로 다른 내용을 저장할 수 없어요.')
        const current = this.read(String(saved.note))
        if (current.trashed) throw Error('이 요청으로 만든 노트는 휴지통에 있어요.')
        if (current.private)
          throw Error('이 노트는 서재 전용으로 변경됐어요. 서재에서 확인해 주세요.')
        // Do not expose a later private revision on a replay.
        return hit(this.read(current.id, 1))
      }
    }
    const note = this.write({ ...newDraft(), title: input.title, body: input.body })
    if (input.requestId)
      this.db
        .prepare('INSERT INTO receipts(requestId,note,digest) VALUES(?,?,?)')
        .run(input.requestId, note.id, digest)
    return hit(note)
  }

  private list(filter: z.infer<typeof listing>, visibility: 'library' | 'public' | 'recent') {
    const terms = normalize(compact(filter.query)).split(' ').filter(Boolean)
    if (terms.length > 16) throw Error('검색어를 16개 이내로 줄여 주세요.')
    const where = ['n.trash=?']
    const args: Array<string | number> = [+filter.trash]
    if (visibility !== 'library') where.push('n.private=0')
    if (filter.pinned) where.push('n.pinned=1')
    if (filter.project !== undefined) {
      where.push('n.project=?')
      args.push(filter.project)
    }
    if (filter.kind) {
      where.push('n.kind=?')
      args.push(filter.kind)
    }
    for (const term of terms) {
      where.push('instr(n.terms,?)>0')
      args.push(term)
    }
    const predicate = ' WHERE ' + where.join(' AND ')
    const order = visibility === 'library' ? 'n.pinned DESC, ' : ''
    const rows = this.db
      .prepare(
        current + predicate + ' ORDER BY ' + order + 'v.updated DESC,n.rowid DESC LIMIT ? OFFSET ?'
      )
      .all(...args, filter.limit, filter.offset)
    return { notes: rows.map((row) => decode(row, terms[0])), where: predicate, args }
  }

  invoke(op: string, data: unknown): unknown {
    switch (op) {
      case 'knowledge:search':
      case 'knowledge:summary': {
        const recent = op === 'knowledge:summary'
        const filter = listing.parse(recent ? { limit: 5 } : query.parse(data))
        return this.list(filter, recent ? 'recent' : 'public').notes.map((note) =>
          recent ? hit(note) : { ...hit(note), revision: note.revision }
        )
      }
      case 'knowledge:list': {
        const filter = listing.parse(data)
        const { notes, where, args } = this.list(filter, 'library')
        const total = Number(
          this.db.prepare('SELECT count(*) AS count FROM notes n' + where).get(...args)?.count
        )
        const projects = this.db
          .prepare("SELECT DISTINCT project FROM notes WHERE project<>'' ORDER BY project")
          .all()
          .map((row) => String(row.project))
        return { items: notes.map(card), projects, total } satisfies NoteList
      }
      case 'knowledge:read': {
        const input = identity
          .extend({ revision: revision.optional(), version: revision.optional() })
          .parse(data)
        const current = this.read(input.id)
        if (input.revision !== undefined && input.revision !== current.revision) throw Error(stale)
        if (input.version !== undefined && input.revision === undefined) throw Error(stale)
        return input.version ? this.read(input.id, input.version) : current
      }
      case 'knowledge:history': {
        const input = ref.parse(data)
        this.checked(input)
        return this.db
          .prepare(
            "SELECT version,updated,json_extract(data,'$.title') AS title FROM versions WHERE note=? ORDER BY version DESC"
          )
          .all(input.id)
          .map(
            (row) =>
              ({
                revision: Number(row.version),
                updated: Number(row.updated),
                title: String(row.title)
              }) satisfies NoteRevision
          )
      }
      case 'knowledge:createBrief':
        return this.tx(() => this.createBrief(data))
      case 'knowledge:save':
        return this.tx(() => {
          const input = save.parse(data)
          if (!input.id && input.revision === undefined) return this.write(input.draft)
          const previous = this.checked(ref.parse(input))
          if (JSON.stringify(payload(previous)) === JSON.stringify(payload(input.draft)))
            return previous
          return this.write(input.draft, previous)
        })
      case 'knowledge:restore':
        return this.tx(() => {
          const input = ref.extend({ version: revision, approved: z.literal(true) }).parse(data)
          const current = this.checked(input)
          if (input.version >= current.revision) throw Error(stale)
          const older = this.read(input.id, input.version)
          return this.write({ ...older, private: older.private || current.private }, current)
        })
      case 'knowledge:trash':
      case 'knowledge:recover':
      case 'knowledge:purge':
        return this.tx(() => {
          const input = ref.extend({ approved: z.literal(true) }).parse(data)
          const current = this.checked(input, op !== 'knowledge:trash')
          if (op === 'knowledge:purge') {
            this.db.prepare('DELETE FROM notes WHERE id=?').run(input.id)
            return { removed: true }
          }
          return this.write(current, current, op === 'knowledge:trash')
        })
      default:
        throw Error('지원하지 않는 서재 요청이에요.')
    }
  }
}
