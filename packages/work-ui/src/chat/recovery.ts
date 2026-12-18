import type { Room, Row } from '../feed.ts'
import { accessKey, privateText } from './preferences.ts'

export type ForwardAttempt = {
  id: string
  source: string
  destination: string
  comment: string
  createdAt: string
}
export type EditDraft = { id: string; contentMd: string; createdAt: string }
type RecordData = { row: Row } | { forward: ForwardAttempt } | { edit: EditDraft }
const prefix = 'aibo.buzz.outbox.v1.'
const encoder = new TextEncoder()
export const grantKey = (r: Room) => JSON.stringify([r.viewerSession, accessKey(r)])
const locationFor = (r: Room) =>
  prefix + JSON.stringify([r.viewerSession, r.viewerId, r.workspaceId, r.projectId, accessKey(r)]) + '.'

// A filtered room list proves nothing about other projects. Only sweep an
// entire login when a different authenticated login has actually been seen.
export function recoveryIndex(user: string, workspace: string, rooms: Room[], project?: string) {
  const indexed = new Map<string, string[]>()
  const valid = new Set(rooms.map(locationFor))
  const login = rooms[0]?.viewerSession
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(prefix)) continue
      const base = key.slice(0, key.lastIndexOf('.') + 1)
      try {
        const [session, viewer, ws, owner] = JSON.parse(base.slice(prefix.length, -1))
        if (login && login !== session) sessionStorage.removeItem(key)
        else if (user === viewer && workspace === ws && (!project || owner === project)) {
          if (!valid.has(base)) sessionStorage.removeItem(key)
          else indexed.set(base, [...(indexed.get(base) ?? []), key])
        }
      } catch {
        sessionStorage.removeItem(key)
      }
    }
  } catch {
    // A disabled store is handled per send so it cannot block the composer.
  }
  return indexed
}

const bytes = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0))
function base64(data: Uint8Array) {
  let s = ''
  for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...data.subarray(i, i + 8192))
  return btoa(s)
}

// Only store authenticated ciphertext for this tab. Fresh channel access is
// needed to obtain the key again. Never serialize trays, File or preview URLs.
export class Recovery {
  private readonly base: string
  private key?: Promise<CryptoKey>
  private active = new Set<string>()
  private writes = new Map<string, RecordData>()
  readonly temporary = new Set<string>()
  constructor(private readonly room: Room) {
    this.base = locationFor(room)
  }
  private secret() {
    return (this.key ??= crypto.subtle.importKey('raw', bytes(this.room.recoveryKey), 'AES-GCM', false, [
      'encrypt',
      'decrypt'
    ]))
  }
  async store(data: RecordData) {
    const row = 'row' in data ? data.row : undefined
    const id = 'row' in data ? data.row.id : 'forward' in data ? data.forward.id : data.edit.id
    const path = this.base + (row ? 'r' : 'forward' in data ? 'f' : 'e') + id
    const sensitive =
      'row' in data
        ? privateText(data.row.contentMd) || data.row.attachments.some((f) => privateText(f.filename))
        : privateText('forward' in data ? data.forward.comment : data.edit.contentMd)
    if (sensitive) {
      this.remove(path)
      this.temporary.add(id)
      return
    }
    this.active.add(path)
    this.writes.set(path, data)
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const additionalData = encoder.encode(path)
      const payload = row
        ? {
            row: {
              ...row,
              attachments: row.attachments.map(({ id, filename, mimeType, sizeBytes }) => ({
                id,
                filename,
                mimeType,
                sizeBytes
              }))
            }
          }
        : data
      const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData },
        await this.secret(),
        encoder.encode(JSON.stringify(payload))
      )
      if (this.writes.get(path) !== data) return
      sessionStorage.setItem(path, base64(iv) + '.' + base64(new Uint8Array(encrypted)))
      this.temporary.delete(id)
    } catch {
      if (this.writes.get(path) === data) {
        // Never recover an earlier edit if the latest revision did not fit.
        if ('edit' in data) this.remove(path)
        this.temporary.add(id)
      }
    } finally {
      if (this.writes.get(path) === data) this.writes.delete(path)
    }
  }
  hasRecords(index: Map<string, string[]>) {
    return index.has(this.base)
  }
  async restore(index: Map<string, string[]>, accept: (data: RecordData) => void) {
    await Promise.all(
      (index.get(this.base) ?? []).map(async (path) => {
        const id = path.slice(this.base.length + 1)
        this.active.add(path)
        try {
          const [iv, payload] = sessionStorage.getItem(path)!.split('.')
          const plain = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: bytes(iv), additionalData: encoder.encode(path) },
            await this.secret(),
            bytes(payload)
          )
          if (!this.active.has(path)) return
          const data: RecordData = JSON.parse(new TextDecoder().decode(plain))
          const item = 'row' in data ? data.row : 'forward' in data ? data.forward : data.edit
          if (item.id !== id || !(Date.now() - Date.parse(item.createdAt) < 86400000))
            return this.remove(path)
          if ('edit' in data && typeof data.edit.contentMd !== 'string') return this.remove(path)
          if ('row' in data) {
            const row = data.row
            if (
              row.authorId !== this.room.viewerId ||
              row.channelId !== this.room.id ||
              row.clientMsgId !== id ||
              row.authorType !== 'user' ||
              !row.pending ||
              !Array.isArray(row.attachments)
            )
              return this.remove(path)
            if (row.pending === 'sending') row.pending = 'unknown'
          }
          accept(data)
        } catch {
          this.remove(path)
        }
      })
    )
  }
  private remove(path: string) {
    if (!this.active.delete(path)) return
    this.writes.delete(path)
    try {
      sessionStorage.removeItem(path)
    } catch {
      // Storage disabled.
    }
  }
  forgetEdit(id: string) {
    this.temporary.delete(id)
    this.remove(this.base + 'e' + id)
  }
  forget(id: string, rowOnly = false) {
    this.temporary.delete(id)
    for (const type of rowOnly ? ['r'] : ['r', 'f']) this.remove(this.base + type + id)
  }
  revoke() {
    for (const path of this.active) this.remove(path)
    this.temporary.clear()
  }
}
