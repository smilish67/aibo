import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { idSchema, type Character } from '../../shared/domain'
import {
  canCite,
  evidenceLimit,
  type EvidenceItem,
  type EvidencePreview,
  type EvidenceResult
} from '../../shared/evidence'
import { permitted, preferences, sources, sourceSchema, type Hit } from '../../shared/guide'
import { dayOf } from '../../shared/schedule'
import { ROOM_TEXT_LIMIT, type RoomFile } from '../../shared/workroom'
import { normalize, summarize, type WorkIndex } from './search'

const itemSchema = z.strictObject({
  source: sourceSchema,
  id: idSchema,
  message: idSchema.optional(),
  query: z.string().trim().max(400)
})
const request = z.strictObject({
  owner: idSchema,
  items: z.array(itemSchema).min(1).max(evidenceLimit)
})
const approval = z.strictObject({ owner: idSchema, token: z.uuid(), approved: z.literal(true) })
const lifetime = 5 * 60 * 1000
const resultLimit = 50
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
class EvidenceError extends Error {}
const changed = () =>
  new EvidenceError('출처나 권한이 바뀌었어요. 검색에서 자료를 다시 선택해 주세요.')
const expired = () => new EvidenceError('자료 검토가 종료됐어요. 다시 미리 보기를 열어 주세요.')
const unreadable = () =>
  new EvidenceError(
    '본문을 읽을 수 없거나 긴 파일이 있어요. 해당 파일을 빼거나 필요한 부분만 새 노트로 저장해 주세요.'
  )
const identity = ({ source, id, message }: Omit<EvidenceItem, 'query'>) =>
  JSON.stringify([source, id, message])

type FileQuote = { hit: Hit; file: RoomFile; excerpt: string; proof: string }
type Resolved = { hit: Hit; excerpt: string; proof: string }
type Bundle = { hits: Hit[]; body: string; proof: string }
type Session = {
  controller: AbortController
  owner: string
  chat: string
  revision: number
  timer?: NodeJS.Timeout
  candidate?: { token: string; expires: number; items: EvidenceItem[]; proof: string; name: string }
}
function inline(value: string) {
  // A citation should stay a single visible line, even if a note contains
  // Markdown links, HTML, heading syntax or invisible direction controls.
  return value
    .replace(/[\s\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]+/gu, ' ')
    .trim()
    .replace(/([\\\x60*_[\]{}<>!|])/g, '\\$1')
}
function markdown(rows: Resolved[]) {
  return (
    '# 참고 자료\n\n' +
    rows
      .map(({ hit, excerpt }, i) => {
        const version = hit.file ? ' · v' + hit.file.revision : ''
        const heading =
          '## [' + (i + 1) + '] ' + sources[hit.source] + version + ' · ' + inline(hit.title)
        const body = inline(excerpt)
        return heading + (body ? '\n\n> ' + body : '')
      })
      .join('\n\n') +
    '\n'
  )
}
function requireFile(files: RoomFile[], hit: Hit, owner: string) {
  const f = files.find((value) => value.id === hit.id)
  if (
    !f ||
    f.characterId !== owner ||
    f.trashedAt !== null ||
    f.revision !== hit.file?.revision ||
    f.kind !== hit.file.kind ||
    f.name !== hit.file.name
  )
    throw changed()
  if (!f.canAttach) throw unreadable()
  return f
}
function version(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw changed()
  return value
}

export class Evidence {
  private current?: Session
  private closed = false
  constructor(private guide: WorkIndex) {}

  private active(session: Session) {
    if (this.closed || this.current !== session || session.controller.signal.aborted)
      throw expired()
    const { store } = this.guide
    if (store.active !== session.owner || store.activeChat !== session.chat) throw changed()
    const who = store.profile(session.owner)
    if (who.rev !== session.revision) throw changed()
    if (!who.tools.includes('files'))
      throw new EvidenceError('현재 캐릭터의 보관함 도구를 켜 주세요.')
    return who
  }

  private async lookup(session: Session, who: Character, item: EvidenceItem) {
    const { source, query } = item
    const { results } = await this.guide.search(
      who,
      query,
      source,
      resultLimit,
      session.controller.signal
    )
    this.active(session)
    const matches = results.filter((hit) => identity(hit) === identity(item))
    if (matches.length !== 1 || !canCite(matches[0])) throw changed()
    const hit = matches[0]
    if (!preferences(who).excerpts && hit.excerpt !== '') throw changed()
    return hit
  }

  private async fileQuote(
    session: Session,
    who: Character,
    item: EvidenceItem
  ): Promise<FileQuote> {
    // Only after the exact visible file hit has been resolved. No thumbnails,
    // OCR, raw paths, PDF page images or arbitrary file readers are accepted.
    const hit = await this.lookup(session, who, item)
    const file = requireFile(await this.guide.room.list(who.id), hit, who.id)
    this.active(session)
    if (!preferences(who).excerpts) return { file, hit, excerpt: '', proof: hash(file) }
    let text: string
    try {
      text = await this.guide.room.readText(who.id, file.id, file.revision)
    } catch {
      throw unreadable()
    }
    this.active(session)
    if (!text.trim() || text.length > ROOM_TEXT_LIMIT) throw unreadable()
    const term = normalize(item.query)
    const byName = !term || normalize(file.name + ' ' + file.group).includes(term)
    const excerpt = byName ? summarize(text, term) : hit.excerpt
    return { file, hit, excerpt, proof: hash([file, text]) }
  }

  private async local(session: Session, who: Character, item: EvidenceItem): Promise<Resolved> {
    const hit = await this.lookup(session, who, item)
    const { store, local } = this.guide
    const { source, id, query } = item
    let stamp: unknown
    switch (source) {
      case 'tasks':
      case 'knowledge': {
        // WorkIndex strips version numbers. Re-use only the public search
        // projection here, never the private list or a full notebook document.
        const data = (await local[source].invoke(source + ':search', {
          query,
          limit: resultLimit
        })) as { id: string; title: string; rev?: number; revision?: number }[]
        const row = data.find((r) => r.id === id)
        if (!row) throw changed()
        stamp = version(source === 'tasks' ? row.rev : row.revision)
        break
      }
      case 'chats': {
        if (!hit.message || !hit.owner || (hit.owner !== who.id && !preferences(who).allChats))
          throw changed()
        const message = store.find('messages', hit.message)
        if (!message || message.chatId !== id || message.state !== 'ready' || message.hits?.length)
          throw changed()
        // Hash just this selected message. Do not fetch a surrounding thread.
        stamp = [message.created, message.sender, message.role, hash(message.body)]
        break
      }
      case 'schedule':
        stamp = version(store.find('events', id)?.rev)
        break
      case 'team': {
        const job = store.find('jobs', id)
        if (!job || job.owner !== who.id) throw changed()
        stamp = [
          job.owner,
          job.run,
          job.state,
          job.updated,
          hash(job.brief),
          job.steps.map((s) => [s.id, s.state, hash(s.body)])
        ]
        break
      }
      case 'focus': {
        const focus = store.find('focus', id)
        if (!focus) throw changed()
        stamp = hash(focus)
        break
      }
      case 'activity':
        // Local activity entries are immutable. Hiding or clearing an entry
        // removes it from the only search projection used here.
        stamp = id
        break
      default:
        throw changed()
    }
    this.active(session)
    return { hit, excerpt: hit.excerpt, proof: hash(stamp) }
  }

  private async collect(session: Session, items: EvidenceItem[]): Promise<Bundle> {
    const who = this.active(session)
    for (const item of items) {
      if (!permitted(who, item.source)) throw changed()
      if (
        !['chats', 'tasks', 'knowledge', 'schedule', 'team', 'files', 'activity', 'focus'].includes(
          item.source
        ) ||
        (item.source === 'chats') !== !!item.message
      )
        throw new EvidenceError(
          '이 결과는 참고 자료에 담을 수 없어요. 메시지나 문서 등 원본이 있는 항목을 선택해 주세요.'
        )
    }
    const files = new Map<string, FileQuote>()
    // Parse selected files serially to bound peak memory for office documents.
    for (const item of items)
      if (item.source === 'files') files.set(item.id, await this.fileQuote(session, who, item))
    if (files.size) {
      const live = await this.guide.room.list(who.id)
      this.active(session)
      for (const { hit } of files.values()) requireFile(live, hit, who.id)
    }
    const rows = await Promise.all(
      items.map((item) =>
        item.source === 'files' ? files.get(item.id)! : this.local(session, who, item)
      )
    )
    this.active(session)
    const hits = rows.map((r) => r.hit)
    const body = markdown(rows)
    const proof = hash([
      who.id,
      who.rev,
      this.guide.store.settings.timezone,
      hits,
      body,
      rows.map((r) => r.proof)
    ])
    return { body, hits, proof }
  }

  private async prepare(input: z.infer<typeof request>): Promise<EvidencePreview> {
    const { owner, items } = input
    if (new Set(items.map(identity)).size !== items.length)
      throw new EvidenceError('같은 출처는 한 번만 선택해 주세요.')
    this.release()
    const { store } = this.guide
    if (owner !== store.active) throw changed()
    const session: Session = {
      owner,
      chat: store.activeChat,
      revision: store.profile(owner).rev,
      controller: new AbortController()
    }
    this.current = session
    try {
      const { hits, proof, body } = await this.collect(session, items)
      this.active(session)
      const token = randomUUID(),
        expires = Date.now() + lifetime
      const name = '참고 자료 ' + dayOf(Date.now(), this.guide.store.settings.timezone) + '.md'
      session.candidate = { items, token, expires, proof, name }
      session.timer = setTimeout(() => {
        if (this.current === session) this.release()
      }, lifetime)
      session.timer.unref()
      return { token, expires, body, hits: structuredClone(hits) }
    } catch (error) {
      if (this.current === session) this.release()
      throw error
    }
  }

  private async save(input: z.infer<typeof approval>): Promise<EvidenceResult> {
    const session = this.current,
      offer = session?.candidate
    if (!session || !offer || offer.token !== input.token || input.owner !== session.owner)
      throw expired()
    session.candidate = undefined
    try {
      if (Date.now() >= offer.expires) throw expired()
      const { body, hits, proof } = await this.collect(session, offer.items)
      this.active(session)
      if (Date.now() >= offer.expires) throw expired()
      if (proof !== offer.proof) throw changed()
      const stored = await this.guide.room.saveText(
        input.owner,
        offer.name,
        body,
        '참고 자료',
        offer.token
      )
      const { id, revision, name, kind } = stored
      return { file: { id, revision, name, kind }, hits: structuredClone(hits) }
    } finally {
      if (this.current === session) this.release()
    }
  }

  async invoke<T = unknown>(op: string, data: unknown): Promise<T> {
    if (this.closed) throw expired()
    try {
      if (op === 'evidence:prepare') return (await this.prepare(request.parse(data))) as T
      if (op === 'evidence:save') return (await this.save(approval.parse(data))) as T
      throw new EvidenceError('지원하지 않는 참고 자료 작업이에요.')
    } catch (error) {
      if (error instanceof EvidenceError) throw error
      if (error instanceof z.ZodError)
        throw new EvidenceError('자료를 1~8개 선택하고 미리 본 내용을 확인해 주세요.')
      throw new EvidenceError(
        '참고 자료를 확인하지 못했어요. 출처와 보관함을 확인하고 다시 시도해 주세요.'
      )
    }
  }
  release() {
    if (!this.current) return
    clearTimeout(this.current.timer)
    this.current.controller.abort()
    this.current = undefined
  }
  close() {
    this.closed = true
    this.release()
  }
}
