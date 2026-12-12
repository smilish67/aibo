import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, closeSync, openSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { deconflictCopyName } from '../../shared/file-import/import-copy-name'
import {
  ROOM_FILE_BYTES,
  ROOM_FILE_COUNT,
  ROOM_VERSION_LIMIT,
  type RoomChange,
  type RoomFile,
  type RoomGroupMove
} from '../../shared/workroom'
import { character, contentFlags, fileId, fileName, groupName, STALE, version } from './model'

const SCHEMA = [
  'PRAGMA trusted_schema=OFF',
  'PRAGMA busy_timeout=3000',
  'PRAGMA foreign_keys=ON',
  'PRAGMA synchronous=FULL',
  'PRAGMA secure_delete=ON',
  'CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, created INTEGER NOT NULL, trashed INTEGER)',
  'CREATE TABLE IF NOT EXISTS objects(id TEXT PRIMARY KEY, digest TEXT UNIQUE, size INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS chunks(object TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE, offset INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(object,offset)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS versions(file TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE, revision INTEGER NOT NULL, object TEXT NOT NULL REFERENCES objects(id), name TEXT NOT NULL, folder TEXT NOT NULL, saved INTEGER NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(file,revision))',
  'CREATE TABLE IF NOT EXISTS artifacts(job TEXT PRIMARY KEY, file TEXT NOT NULL UNIQUE REFERENCES files(id) ON DELETE CASCADE)',
  'CREATE TABLE IF NOT EXISTS note_receipts(request TEXT PRIMARY KEY, signature TEXT, file TEXT UNIQUE REFERENCES files(id) ON DELETE SET NULL)',
  'CREATE INDEX IF NOT EXISTS room_objects_by_version ON versions(object)'
].join(';\n')

const FIELDS =
  'SELECT f.id, v.revision, f.created, f.trashed, v.name, v.folder, v.saved, v.reason, o.size, o.digest, v.object FROM files f JOIN versions v ON v.file=f.id JOIN objects o ON o.id=v.object '
const CURRENT = FIELDS + 'WHERE v.revision=f.revision '
const CAPACITY = 2 * 1024 * 1024 * 1024
const CHUNK_BYTES = 256 * 1024
const BROKEN = '작업실 사본의 내용이 바뀌었어요. 원본을 다시 가져와 주세요.'
// Desktop windows and background tasks can own different Workroom facades.
const queues = new Map<string, Promise<void>>()

type Row = Record<string, unknown>
export type Stored = {
  file: RoomFile
  object: string
  digest: string
}

function safeStorageError(error: unknown): Error {
  if (error instanceof Error && !('code' in error) && /[가-힣]/.test(error.message)) return error
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOSPC' || (error as { errcode?: number })?.errcode === 13)
    return Error('디스크에 빈 공간이 부족해요.')
  if (code === 'EACCES' || code === 'EPERM') return Error('작업실 폴더에 접근할 수 없어요.')
  return Error('작업실 사본을 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.')
}

function database(path: string): DatabaseSync {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const stats = lstatSync(path + suffix, { throwIfNoEntry: false })
    if (stats && (!stats.isFile() || stats.nlink !== 1))
      throw Error('안전한 작업실 저장소가 아니에요.')
  }
  if (!existsSync(path)) closeSync(openSync(path, 'wx', 0o600))
  return new DatabaseSync(path, { allowExtension: false })
}

export class RoomStorage {
  readonly root: string
  private readonly device: number
  private readonly inode: number

  constructor(root: string) {
    const base = resolve(root)
    mkdirSync(base, { recursive: true, mode: 0o700 })
    if (!lstatSync(base).isDirectory()) throw Error('작업실은 실제 폴더에서만 열 수 있어요.')
    this.root = realpathSync.native(base)
    const stats = lstatSync(this.root)
    this.device = stats.dev
    this.inode = stats.ino
  }

  run<T>(
    owner: string,
    write: boolean,
    task: (session: RoomSession) => Promise<T> | T,
    signal?: AbortSignal
  ): Promise<T> {
    const id = character(owner)
    const key = createHash('sha256').update(id).digest('hex')
    const path = join(this.root, key + '.sqlite')
    return runKeyedSerializedOperation(queues, path, async () => {
      signal?.throwIfAborted()
      const stats = lstatSync(this.root)
      if (!stats.isDirectory() || stats.dev !== this.device || stats.ino !== this.inode)
        throw Error('작업실 저장소가 바뀌었어요. 원래 폴더를 확인해 주세요.')
      const db = database(path)
      try {
        db.exec(SCHEMA)
        db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
        const result = await task(new RoomSession(db, id))
        signal?.throwIfAborted()
        db.exec('COMMIT')
        return result
      } finally {
        // Closing an unfinished SQLite transaction rolls back both chunks and their metadata.
        db.close()
      }
    }).catch((error) => {
      signal?.throwIfAborted()
      throw safeStorageError(error)
    })
  }
}

export class RoomSession {
  private readonly repeated = new Map<string, StatementSync>()
  constructor(
    private readonly db: DatabaseSync,
    private readonly owner: string
  ) {}

  // A batch can touch every file in a room. Prepare the hot queries only once
  // per transaction. No statement survives closing this character's database.
  private statement(sql: string): StatementSync {
    let prepared = this.repeated.get(sql)
    if (!prepared) {
      prepared = this.db.prepare(sql)
      this.repeated.set(sql, prepared)
    }
    return prepared
  }

  private decode(row: Row): Stored {
    const name = String(row.name)
    const size = Number(row.size)
    const trashedAt = row.trashed === null ? null : Number(row.trashed)
    if (
      fileName(name) !== name ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > ROOM_FILE_BYTES
    )
      throw Error(BROKEN)
    return {
      object: String(row.object),
      digest: String(row.digest),
      file: {
        characterId: this.owner,
        id: fileId(row.id),
        revision: version(row.revision),
        name,
        size,
        group: groupName(row.folder),
        createdAt: Number(row.created),
        updatedAt: Number(row.saved),
        trashedAt,
        change: row.reason as RoomChange,
        ...contentFlags(name, size, trashedAt !== null)
      }
    }
  }

  list(trash = false): RoomFile[] {
    const sql =
      CURRENT +
      (trash ? 'AND f.trashed IS NOT NULL ' : 'AND f.trashed IS NULL ') +
      'ORDER BY v.saved DESC, v.rowid DESC'
    return this.db
      .prepare(sql)
      .all()
      .map((row) => this.decode(row).file)
  }

  get(id: unknown, revision: unknown, trash = false): Stored {
    const row = this.statement(CURRENT + 'AND f.id=?').get(fileId(id))
    if (!row || row.revision !== version(revision) || (row.trashed !== null) !== trash)
      throw Error(STALE)
    return this.decode(row)
  }

  previous(source: Stored, revision: unknown): Stored {
    const row = this.statement(FIELDS + 'WHERE f.id=? AND v.revision=?').get(
      source.file.id,
      version(revision)
    )
    if (!row) throw Error(STALE)
    return this.decode(row)
  }

  history(current: Stored): RoomFile[] {
    return this.db
      .prepare(FIELDS + 'WHERE f.id=? ORDER BY v.revision DESC')
      .all(current.file.id)
      .map((row) => this.decode(row).file)
  }

  /** The chat approval and its file live in different databases. Commit the
   * receipt together with the file so a second delivery cannot create a copy.
   * An ordinary save (no approval id) intentionally creates a distinct file. */
  async note(name: string, group: string, bytes: Buffer, requestId?: string): Promise<RoomFile> {
    const key = requestId && createHash('sha256').update(requestId).digest('hex')
    const signature =
      key &&
      createHash('sha256')
        .update(JSON.stringify([requestId, name, group]))
        .update(bytes)
        .digest('hex')
    if (key) {
      const receipt = this.db
        .prepare('SELECT file,signature FROM note_receipts WHERE request=?')
        .get(key)
      if (receipt) {
        if (receipt.file === null)
          throw Error(
            '이 제안으로 저장한 노트는 영구 삭제됐어요. 필요한 경우 새 노트로 저장해 주세요.'
          )
        if (receipt.signature !== signature)
          throw Error('이미 다른 노트에 사용한 승인이에요. 원래 제안을 확인해 주세요.')
        const row = this.db.prepare(CURRENT + 'AND f.id=?').get(fileId(receipt.file))
        if (!row) throw Error(STALE)
        if (row.trashed !== null)
          throw Error('이 노트는 휴지통에 있어요. 복구한 뒤 다시 확인해 주세요.')
        const current = this.decode(row)
        if (current.file.size !== bytes.length || !this.bytes(current, bytes.length).equals(bytes))
          throw Error('이미 저장한 노트의 내용이 바뀌었어요. 보관함에서 현재 버전을 확인해 주세요.')
        // Renames and moves are user decisions. Keep them and return the live revision.
        return current.file
      }
    }
    const object = await this.put(bytes.length, bytes)
    const saved = await this.record(null, object, name, group, 'create')
    if (key && signature)
      this.db
        .prepare('INSERT INTO note_receipts(request,signature,file) VALUES(?,?,?)')
        .run(key, signature, saved.id)
    return saved
  }

  /** An interrupted desk transaction can safely resume after the room transaction committed. */
  async artifact(jobId: string, name: string, bytes: Buffer): Promise<RoomFile> {
    const mapped = this.db.prepare('SELECT file FROM artifacts WHERE job=?').get(jobId)
    if (mapped) {
      const row = this.db.prepare(CURRENT + 'AND f.id=?').get(fileId(mapped.file))
      if (!row || row.trashed !== null)
        throw Error('이 작업의 사본이 휴지통에 있어요. 복구한 뒤 다시 저장해 주세요.')
      const existing = this.decode(row)
      if (existing.digest !== createHash('sha256').update(bytes).digest('hex'))
        throw Error('이 작업의 사본이 이미 수정됐어요. 원래 결과는 작업실에서 내보내 주세요.')
      for (const _ of this.chunks(existing)) {
        /* Verify the committed content before reusing it. */
      }
      return existing.file
    }
    const object = await this.put(bytes.length, bytes)
    const saved = await this.record(null, object, name, '협업 결과', 'create')
    this.db.prepare('INSERT INTO artifacts(job,file) VALUES(?,?)').run(jobId, saved.id)
    return saved
  }

  async put(size: number, source: AsyncIterable<Buffer> | Buffer): Promise<string> {
    if (!Number.isSafeInteger(size) || size < 0 || size > ROOM_FILE_BYTES)
      throw Error('파일 하나에 128MB까지 보관할 수 있어요.')
    const key = randomUUID()
    this.db.prepare('INSERT INTO objects(id,size) VALUES(?,?)').run(key, size)
    const insert = this.db.prepare('INSERT INTO chunks(object,offset,bytes) VALUES(?,?,?)')
    let offset = 0
    const hash = createHash('sha256')
    for await (const bytes of Buffer.isBuffer(source) ? [source] : source) {
      if (bytes.length > size - offset) throw Error(BROKEN)
      for (let i = 0; i < bytes.length; i += CHUNK_BYTES) {
        const chunk = bytes.subarray(i, i + CHUNK_BYTES)
        insert.run(key, offset, chunk)
        hash.update(chunk)
        offset += chunk.length
      }
    }
    if (offset !== size) throw Error(BROKEN)
    const digest = hash.digest('hex')
    const match = this.db
      .prepare('SELECT id FROM objects WHERE digest=? AND size=?')
      .get(digest, size)
    if (match) {
      this.db.prepare('DELETE FROM objects WHERE id=?').run(key)
      return String(match.id)
    }
    const occupied = Number(this.db.prepare('SELECT sum(size) AS total FROM objects').get()?.total)
    if (occupied > CAPACITY)
      throw Error('캐릭터당 2GB까지 보관할 수 있어요. 휴지통이나 이전 파일을 정리해 주세요.')
    this.db.prepare('UPDATE objects SET digest=? WHERE id=?').run(digest, key)
    return key
  }

  *chunks(item: Stored): Generator<Buffer> {
    const hash = createHash('sha256')
    let position = 0
    for (const row of this.db
      .prepare('SELECT offset,bytes FROM chunks WHERE object=? ORDER BY offset')
      .iterate(item.object)) {
      if (
        row.offset !== position ||
        !(row.bytes instanceof Uint8Array) ||
        row.bytes.length > CHUNK_BYTES ||
        row.bytes.length > item.file.size - position
      )
        throw Error(BROKEN)
      const bytes = Buffer.from(row.bytes)
      hash.update(bytes)
      position += bytes.length
      yield bytes
    }
    if (position !== item.file.size || hash.digest('hex') !== item.digest) throw Error(BROKEN)
  }

  bytes(item: Stored, limit: number): Buffer {
    if (item.file.size > limit)
      throw Error('이 파일은 미리보기 크기 한도를 넘어요. 사본을 내보내서 확인해 주세요.')
    return Buffer.concat([...this.chunks(item)], item.file.size)
  }

  private append(
    previous: Stored | null,
    object: string,
    name: string,
    group: string,
    change: RoomChange
  ): RoomFile {
    const id = previous?.file.id ?? randomUUID()
    const revision = (previous?.file.revision ?? 0) + 1
    const now = Date.now()
    const trash = change === 'trash'
    if (revision > ROOM_VERSION_LIMIT && !trash && change !== 'untrash')
      throw Error('한 파일에 버전 1천 개까지 보관할 수 있어요. 새 사본으로 저장해 주세요.')
    if (
      !previous &&
      Number(this.db.prepare('SELECT count(*) AS n FROM files').get()?.n) >= ROOM_FILE_COUNT
    )
      throw Error('작업실 파일이 3천 개예요. 필요 없는 사본을 정리해 주세요.')
    const folder = groupName(group)
    if (previous)
      this.statement('UPDATE files SET revision=?,trashed=? WHERE id=?').run(
        revision,
        trash ? now : null,
        id
      )
    else
      this.statement('INSERT INTO files(id,revision,created) VALUES(?,?,?)').run(id, revision, now)
    this.statement(
      'INSERT INTO versions(file,revision,object,name,folder,saved,reason) VALUES(?,?,?,?,?,?,?)'
    ).run(id, revision, object, name, folder, now, change)
    return this.get(id, revision, trash).file
  }

  async record(
    previous: Stored | null,
    object: string,
    name: string,
    group: string,
    change: RoomChange
  ): Promise<RoomFile> {
    const folder = groupName(group)
    const id = previous?.file.id ?? ''
    const trash = change === 'trash'
    if (
      !trash &&
      (!previous ||
        previous.file.name !== name ||
        previous.file.group !== folder ||
        previous.file.trashedAt !== null)
    ) {
      const occupied = new Set(
        this.statement(
          'SELECT v.name FROM files f JOIN versions v ON v.file=f.id AND v.revision=f.revision WHERE f.trashed IS NULL AND f.id<>? AND v.folder=?'
        )
          .all(id, folder)
          .map((r) => String(r.name).toLowerCase())
      )
      name = await deconflictCopyName(name, async (candidate) =>
        occupied.has(candidate.toLowerCase())
      )
    }
    return this.append(previous, object, name, folder, change)
  }

  /** The entire destination set has been reserved under the same write transaction. */
  recordMoves(moves: RoomGroupMove[], undo: boolean): RoomFile[] {
    return moves.map((move) => {
      const old = this.get(move.id, move.revision)
      if (old.file.name !== move.name || old.file.group !== move.group) throw Error(STALE)
      if (undo) {
        const before = this.previous(old, move.revision - 1)
        if (
          old.file.change !== 'organize' ||
          before.object !== old.object ||
          before.file.name !== move.toName ||
          before.file.group !== move.toGroup
        )
          throw Error(STALE)
      }
      return this.append(old, old.object, move.toName, move.toGroup, undo ? 'restore' : 'organize')
    })
  }

  purge(item: Stored): void {
    if (item.file.trashedAt === null) throw Error(STALE)
    // Retain only a hash of the approval id after permanent deletion. A
    // delayed retry must never recreate data the user chose to erase.
    this.db.prepare('UPDATE note_receipts SET signature=NULL WHERE file=?').run(item.file.id)
    this.db.prepare('DELETE FROM files WHERE id=?').run(item.file.id)
    this.db.exec(
      'DELETE FROM objects WHERE NOT EXISTS (SELECT 1 FROM versions WHERE versions.object=objects.id)'
    )
  }
}
