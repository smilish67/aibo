import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import {
  defaultSettings,
  settingsSchema,
  profileSchema,
  templates,
  type Character,
  type Chat,
  type Message,
  type Settings,
  type Focus,
  type Asset,
  type Alert,
  type Job
} from '../shared/domain'
import type { Hit } from '../shared/guide'
import type { FileRef } from '../shared/domain'
import type { CalendarEvent } from '../shared/schedule'
type Records = {
  characters: Character
  chats: Chat
  messages: Message
  events: CalendarEvent
  focus: Focus
  alerts: Alert
  jobs: Job
  assets: Asset
}
type Meta = {
  settings: Settings
  active: string
  activeChat: string
  timer: string
  version: number
  lastTick: number
  amadeus: { id: string; fingerprint: string; artId?: string; artHash?: string }
}
export const id = () => randomUUID()
export const brief = (s: string, n = 42) => [...s.trim().replace(/\s+/g, ' ')].slice(0, n).join('')
const noRecord: Record<keyof Records, string> = {
  characters: '캐릭터',
  chats: '대화',
  messages: '메시지',
  events: '일정',
  focus: '집중 기록',
  alerts: '알림',
  jobs: '작업',
  assets: '모델'
}
export class Store {
  readonly db: DatabaseSync
  constructor(root: string) {
    if (root !== ':memory:') mkdirSync(root, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(root === ':memory:' ? root : path.join(root, 'desk.sqlite'))
    this.db.exec(`PRAGMA busy_timeout=3000;PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF;
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS records(
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,id TEXT NOT NULL,parent TEXT NOT NULL,
        value TEXT NOT NULL CHECK(json_valid(value)), UNIQUE(kind,id));
      CREATE INDEX IF NOT EXISTS record_parent ON records(kind,parent,seq);
      CREATE TABLE IF NOT EXISTS sources(owner TEXT NOT NULL, file TEXT NOT NULL, revision INTEGER NOT NULL,
        links TEXT NOT NULL CHECK(json_valid(links)), PRIMARY KEY(owner,file));
      CREATE TABLE IF NOT EXISTS receipts(key TEXT PRIMARY KEY,ref TEXT NOT NULL,created INTEGER NOT NULL);`)
    const v = this.get('version')
    if (v !== undefined && v !== 1) {
      this.db.close()
      throw new Error('더 최신 버전의 아이보에서 만든 작업실이에요.')
    }
    this.tx(() => {
      if (!v) {
        this.set('version', 1)
        this.set('settings', defaultSettings())
        this.set('timer', '')
        this.set('lastTick', Date.now())
        const [main] = templates.slice(0, 3).map((p) => this.newProfile(p))
        this.activate(main.id, this.createChat(main.id).id)
      }
      this.set('settings', settingsSchema.parse(this.settings))
      // Do not replay an interrupted turn or send its data again after restart.
      for (const r of this.db
        .prepare(
          "SELECT value FROM records WHERE kind='messages' AND json_extract(value,'$.state')='stream'"
        )
        .all()) {
        const m = JSON.parse(r.value as string) as Message
        this.put('messages', {
          ...m,
          state: 'stopped',
          body: m.body || '앱을 닫아 답변이 중단됐어요.'
        })
      }
      for (const c of this.list('chats')) if (c.running) this.put('chats', { ...c, running: false })
      for (const j of this.list('jobs'))
        if (j.state === 'running')
          this.put('jobs', {
            ...j,
            state: 'failed',
            steps: j.steps.map((s) =>
              s.state === 'running'
                ? { ...s, state: 'failed', error: '작업 중 앱을 닫았어요. 다시 이어갈 수 있어요.' }
                : s
            )
          })
    })
  }
  get<K extends keyof Meta>(k: K): Meta[K] | undefined {
    const r = this.db.prepare('SELECT value FROM meta WHERE k=?').get(k)
    return r && JSON.parse(r.value as string)
  }
  set<K extends keyof Meta>(k: K, value: Meta[K]) {
    this.db
      .prepare(
        'INSERT INTO meta(k,value) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET value=excluded.value'
      )
      .run(k, JSON.stringify(value))
  }
  get settings() {
    return this.get('settings')!
  }
  get active() {
    return this.get('active')!
  }
  get activeChat() {
    return this.get('activeChat')!
  }
  get timer() {
    const i = this.get('timer')
    return i ? (this.find('focus', i) ?? null) : null
  }
  private effects?: (() => void)[]
  /** Nested writes join one transaction. A rejected approval must never start work. */
  afterCommit(run: () => void) {
    if (this.effects) this.effects.push(run)
    else if (this.db.isTransaction) throw Error('승인 내용을 저장한 뒤 다시 시도해 주세요.')
    else run()
  }
  tx<T>(f: () => T): T {
    if (this.db.isTransaction) return f()
    this.db.exec('BEGIN IMMEDIATE')
    const effects: (() => void)[] = []
    this.effects = effects
    let result: T
    try {
      result = f()
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    } finally {
      this.effects = undefined
    }
    for (const run of effects) run()
    return result
  }
  find<K extends keyof Records>(kind: K, key: string): Records[K] | undefined {
    const r = this.db.prepare('SELECT value FROM records WHERE kind=? AND id=?').get(kind, key)
    return r && JSON.parse(r.value as string)
  }
  require<K extends keyof Records>(kind: K, key: string): Records[K] {
    const r = this.find(kind, key)
    if (!r) throw new Error(noRecord[kind] + ' 정보를 찾을 수 없어요.')
    return r
  }
  list<K extends keyof Records>(kind: K, parent?: string, limit = 100000): Records[K][] {
    const s =
      parent == null
        ? this.db
            .prepare('SELECT value FROM records WHERE kind=? ORDER BY seq DESC LIMIT ?')
            .all(kind, limit)
        : this.db
            .prepare(
              'SELECT value FROM records WHERE kind=? AND parent=? ORDER BY seq DESC LIMIT ?'
            )
            .all(kind, parent, limit)
    return s.map((r) => JSON.parse(r.value as string))
  }
  put<K extends keyof Records>(kind: K, r: Records[K]): Records[K] {
    const parent = 'chatId' in r ? r.chatId : 'owner' in r ? r.owner : ''
    this.db
      .prepare(
        'INSERT INTO records(kind,id,parent,value) VALUES(?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value,parent=excluded.parent'
      )
      .run(kind, r.id, parent, JSON.stringify(r))
    return r
  }
  remove<K extends keyof Records>(kind: K, key: string) {
    this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind, key)
  }
  claim(key: string, ref: string) {
    return !!this.db
      .prepare('INSERT OR IGNORE INTO receipts(key,ref,created) VALUES (?,?,?)')
      .run(key, ref, Date.now()).changes
  }
  claimed(key: string) {
    return this.db.prepare('SELECT ref FROM receipts WHERE key=?').get(key)?.ref as
      string | undefined
  }
  profile(key: string) {
    const c = this.require('characters', key)
    if (c.archived) throw new Error('제작소에서 이 캐릭터를 먼저 복원해 주세요.')
    return c
  }
  newProfile(data: unknown): Character {
    const profile = profileSchema.parse(data)
    return this.saveProfile({
      ...profile,
      id: id(),
      rev: 0,
      created: Date.now(),
      memory: '',
      archived: false,
      asset: null
    })
  }
  saveProfile(input: Character): Character {
    const others = this.list('characters').filter((p) => p.id !== input.id)
    if (
      others.some(
        (p) => p.name.normalize('NFC').toLowerCase() === input.name.normalize('NFC').toLowerCase()
      )
    )
      throw new Error('이미 같은 이름의 캐릭터가 있어요.')
    if (others.length >= 80) throw new Error('한 작업실에는 캐릭터를 80명까지 만들 수 있어요.')
    const asset = input.assetId ? this.require('assets', input.assetId) : null
    return this.put('characters', { ...input, asset, rev: input.rev + 1 })
  }
  createChat(owner: string) {
    const who = this.profile(owner)
    const now = Date.now()
    return this.put('chats', {
      id: id(),
      owner,
      title: '새 대화',
      created: now,
      updated: now,
      pinned: false,
      archived: false,
      draft: '',
      files: [],
      unread: false,
      running: false,
      providerId: who.providerId
    })
  }
  activate(owner: string, chatId?: string) {
    const profile = this.profile(owner)
    let chat = chatId
      ? this.require('chats', chatId)
      : this.list('chats', owner)
          .filter((c) => !c.archived && c.providerId === profile.providerId)
          .sort((a, b) => b.updated - a.updated)[0]
    if (!chat) chat = this.createChat(owner)
    if (chat.owner !== owner) throw new Error('이 대화는 다른 캐릭터의 작업실에 있어요.')
    if (chat.archived || chat.unread)
      chat = this.put('chats', { ...chat, archived: false, unread: false })
    this.set('active', owner)
    this.set('activeChat', chat.id)
    return chat
  }
  append(chatId: string, extra: Pick<Message, 'role' | 'body' | 'sender'> & Partial<Message>) {
    const now = Date.now()
    const chat = this.require('chats', chatId)
    const first = extra.role === 'user' && chat.title === '새 대화'
    this.put('chats', {
      ...chat,
      updated: now,
      title: first ? brief(extra.body) || extra.files?.[0]?.name || '새 대화' : chat.title,
      unread: chatId !== this.activeChat
    })
    return this.put('messages', { id: id(), state: 'ready', created: now, ...extra, chatId })
  }
  /** Source links stay on this device. Excerpts live only in the reviewed file. */
  rememberLinks(owner: string, file: FileRef, hits: Hit[]) {
    const links = hits.map((hit) => ({ ...hit, excerpt: '' }))
    this.db
      .prepare('INSERT OR REPLACE INTO sources(owner,file,revision,links) VALUES(?,?,?,?)')
      .run(owner, file.id, file.revision, JSON.stringify(links))
  }
  forgetLinks(owner: string, file: string) {
    this.db.prepare('DELETE FROM sources WHERE owner=? AND file=?').run(owner, file)
  }
  links(owner: string, files: FileRef[]): Hit[] | undefined {
    const links: Hit[] = []
    for (const file of files) {
      const row = this.db
        .prepare('SELECT links FROM sources WHERE owner=? AND file=? AND revision=?')
        .get(owner, file.id, file.revision)
      if (row) links.push(...(JSON.parse(row.links as string) as Hit[]))
    }
    if (!links.length) return
    const unique = new Map<string, Hit>()
    for (const h of links) {
      const key = JSON.stringify([h.source, h.id, h.message, h.owner, h.day, h.file?.revision])
      if (!unique.has(key)) unique.set(key, h)
    }
    return [...unique.values()]
  }
  history(chatId: string, before?: string, size = 120): Message[] {
    const rows = this.db
      .prepare(
        `SELECT value FROM records WHERE kind='messages' AND parent=?
      AND seq < COALESCE((SELECT seq FROM records WHERE kind='messages' AND parent=? AND id=?),9223372036854775807)
      ORDER BY seq DESC LIMIT ?`
      )
      .all(chatId, chatId, before ?? '', size)
    return rows.map((r) => JSON.parse(r.value as string)).reverse()
  }
  search(q: string, stars = false): Message[] {
    const rows = this.db
      .prepare(
        `SELECT value FROM records WHERE kind='messages' AND
      (?=0 OR json_extract(value,'$.star')=1) AND instr(lower(json_extract(value,'$.body')), lower(?))>0
      ORDER BY seq DESC LIMIT 100`
      )
      .all(Number(stars), q.trim().normalize('NFC'))
    return rows.map((r) => JSON.parse(r.value as string))
  }
  findInConversations(term: string, owner?: string): Message[] {
    const rows = this.db
      .prepare(
        `SELECT m.value FROM records m
      JOIN records c ON c.kind='chats' AND c.id=m.parent
      JOIN records p ON p.kind='characters' AND p.id=c.parent
      WHERE m.kind='messages' AND json_extract(m.value,'$.state')='ready'
      AND json_extract(c.value,'$.archived')=0 AND json_extract(p.value,'$.archived')=0
      AND (?='' OR c.parent=?) AND instr(lower(json_extract(m.value,'$.body')),lower(?))>0
      ORDER BY m.seq DESC LIMIT 60`
      )
      .all(owner ?? '', owner ?? '', term)
    return rows.map((row) => JSON.parse(row.value as string))
  }
  around(chatId: string, messageId: string): Message[] {
    const anchor = this.require('messages', messageId)
    if (anchor.chatId !== chatId) throw Error('이 메시지가 있는 대화를 열어 주세요.')
    const newer = this.db
      .prepare(
        `SELECT value FROM records WHERE kind='messages' AND parent=? AND
      seq>(SELECT seq FROM records WHERE kind='messages' AND parent=? AND id=?)
      ORDER BY seq LIMIT 24`
      )
      .all(chatId, chatId, messageId)
    return [
      ...this.history(chatId, messageId, 24),
      anchor,
      ...newer.map((row) => JSON.parse(row.value as string))
    ]
  }
  fork(messageId: string) {
    const m = this.require('messages', messageId)
    const origin = this.require('chats', m.chatId)
    if (m.state === 'stream') throw new Error('답변이 끝나면 대화를 나눌 수 있어요.')
    return this.tx(() => {
      const chat = this.createChat(origin.owner)
      const ids = new Map<string, string>()
      for (const row of this.db
        .prepare(
          "SELECT value FROM records WHERE kind='messages' AND parent=? AND seq<=(SELECT seq FROM records WHERE kind='messages' AND id=?) ORDER BY seq"
        )
        .iterate(origin.id, m.id)) {
        const item = JSON.parse(row.value as string) as Message
        const { proposal, decision, parent, ...copy } = item
        const next = id()
        ids.set(item.id, next)
        this.put('messages', {
          ...copy,
          id: next,
          chatId: chat.id,
          star: false,
          parent: parent ? ids.get(parent) : undefined
        })
      }
      this.put('chats', {
        ...chat,
        title: '갈래 · ' + brief(origin.title, 56),
        providerId: origin.providerId
      })
      return this.activate(origin.owner, chat.id)
    })
  }
  deleteChat(chatId: string) {
    if (
      this.require('chats', chatId).running ||
      this.list('jobs', chatId).some((j) => j.state === 'running' || j.state === 'review')
    )
      throw new Error('진행 중인 답변이나 작업을 먼저 마쳐 주세요.')
    this.tx(() => {
      this.db.prepare("DELETE FROM records WHERE kind='messages' AND parent=?").run(chatId)
      this.remove('chats', chatId)
      if (this.activeChat === chatId) this.activate(this.active)
    })
  }
  close() {
    this.db.close()
  }
}
