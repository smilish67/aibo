import type { DocumentMode } from '../../../../packages/canvas-bridge/src/document-types'
import { RequestError } from '../../../../packages/client/src/transport.ts'
import type { AiboClient } from '@aibo/protocol'

export type Link = { id: string; title: string }
export type PageSummary = Link & {
  revision: number
  mode: DocumentMode
  template: boolean
  updatedAt: string
  archivedAt: string | null
  excerpt: string
}
export type PageData = Omit<PageSummary, 'excerpt'> & {
  snapshot: string | null
  plainText: string
  references: string[]
  backlinks: Link[]
}
export type Version = {
  revision: number
  title: string
  updatedAt: string
  author?: string
  excerpt: string
}
type Content = { data: Uint8Array; plainText: string }
type Cache = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Saved = Pick<PageSummary, 'revision' | 'updatedAt' | 'archivedAt'>
type Local = { snapshot: string; baseTitle: string; title: string; revision: number }
type Editor = {
  apply: (bytes: Uint8Array) => Promise<void> | void
  snapshot: () => Content
  references?: () => string[]
}
export type SaveState = {
  phase: 'ready' | 'pending' | 'saving' | 'conflict' | 'error' | 'archived' | 'revoked'
  revision: number
  title: string
  otherTitle?: string
  updatedAt: string
  template: boolean
  backlinks: Link[]
  references: string[]
  message?: string
}

export function b64(bytes: Uint8Array) {
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 24576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
  return chunks.join('')
}
export function decode(text: string) {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
}

export function readDraft(store: Cache | undefined, key: string): Local | undefined {
  try {
    const raw = store?.getItem(key)
    if (!raw) return
    const obj = JSON.parse(raw)
    if (
      typeof obj.snapshot === 'string' &&
      obj.snapshot.length > 0 &&
      obj.snapshot.length < 12 * 1024 * 1024 &&
      Number.isSafeInteger(obj.revision) &&
      typeof obj.baseTitle === 'string' &&
      typeof obj.title === 'string'
    )
      return obj
  } catch {}
}

/** The local editor owns the Y.Doc. Core owns revisions, title and access.
 * Never acknowledge typing that happened after a request left this process. */
export class DocumentSync {
  #current: PageData
  #content?: Content
  #title: string
  #other?: string
  #timer?: ReturnType<typeof setTimeout>
  #dirty = 0
  #ack = 0
  #pending = Promise.resolve()
  #disposed = false
  #blocked = false
  #retries = 0
  #warning?: string
  #assets = new Map<string, { blob: Blob; promise?: Promise<void> }>()

  constructor(
    private client: Pick<AiboClient, 'request'>,
    readonly path: string,
    first: PageData,
    private editor: Editor,
    private listener: (state: SaveState) => void,
    private readonly readonlyView: boolean,
    private draft?: { store: Cache; key: string }
  ) {
    this.#current = first
    this.#title = first.title
    this.#state(first.archivedAt ? 'archived' : 'ready')
  }
  get dirty() {
    return this.#dirty !== this.#ack || this.#assets.size > 0
  }
  get revision() {
    return this.#current.revision
  }
  get title() {
    return this.#title
  }
  #state(phase: SaveState['phase'], message?: string) {
    const { revision, updatedAt, template, backlinks, references } = this.#current
    if (!this.#disposed)
      this.listener({
        phase,
        revision,
        updatedAt,
        template,
        backlinks,
        references,
        title: this.#title,
        otherTitle: this.#other,
        message: message ?? this.#warning
      })
  }
  remember() {
    if (!this.draft || this.#disposed || this.readonlyView) return
    try {
      const { store, key } = this.draft
      if (!this.dirty) {
        store.removeItem(key)
        return
      }
      if (!this.#content) return
      const local: Local = {
        revision: this.revision,
        title: this.#title,
        baseTitle: this.#current.title,
        snapshot: b64(this.#content.data)
      }
      store.setItem(key, JSON.stringify(local))
      this.#warning = undefined
    } catch {
      this.#warning = '이 탭에 임시 보관할 공간이 부족합니다. 저장 전까지 창을 열어 두세요.'
    }
  }
  async start(local?: Local) {
    if (this.readonlyView || this.#current.archivedAt) return
    if (local) {
      await this.editor.apply(decode(local.snapshot))
      if (local.title !== local.baseTitle) {
        this.#title = local.title
        if (local.baseTitle !== this.#current.title && local.title !== this.#current.title)
          this.#other = this.#current.title
      }
    }
    if (local || !this.#current.snapshot) {
      this.#content = this.editor.snapshot()
      this.#changed()
      await this.flush()
    }
  }
  rename(title: string) {
    if (this.readonlyView || this.#blocked || this.#disposed || this.#title === title) return
    this.#title = title
    this.#content ??= this.editor.snapshot()
    this.#changed()
  }
  change(data: Uint8Array, plainText: string) {
    if (this.readonlyView || this.#blocked || this.#disposed) return
    this.#content = { data, plainText }
    this.#changed()
  }
  #changed() {
    this.#dirty++
    this.#retries = 0
    clearTimeout(this.#timer)
    if (this.#other !== undefined) {
      this.#state('conflict')
      this.remember()
      return
    }
    this.#state('pending')
    this.#timer = setTimeout(() => {
      void this.flush()
    }, 520)
  }
  chooseTitle(keepLocal: boolean) {
    if (this.#other === undefined) return
    if (!keepLocal) this.#title = this.#other
    this.#other = undefined
    this.#changed()
    void this.flush()
  }
  #error(err: unknown) {
    if (this.#disposed) return
    this.remember()
    if (err instanceof RequestError && [401, 403, 404].includes(err.status)) {
      this.#blocked = true
      this.#state('revoked')
      return
    }
    const tooLarge = err instanceof RequestError && (err.status === 413 || err.code === 'invalid_input')
    const retryable = !(err instanceof RequestError) || err.status >= 500 || err.status === 409
    this.#state(
      'error',
      tooLarge
        ? '문서나 첨부가 저장 한도를 넘었습니다. 파일로 보관하거나 크기를 줄이세요.'
        : this.#assets.size
          ? '첨부 파일을 올리지 못했습니다. 이 창에서 다시 시도하세요.'
          : this.dirty
            ? '변경 사항을 저장하지 못했습니다. 연결을 확인하고 다시 시도하세요.'
            : '다른 사람의 변경 사항을 가져오지 못했습니다.'
    )
    if (retryable && this.dirty && this.#retries < 4) {
      clearTimeout(this.#timer)
      this.#timer = setTimeout(
        () => {
          void this.flush()
        },
        1500 * 2 ** this.#retries++
      )
    }
  }
  #serial(job: () => Promise<void>) {
    this.#pending = this.#pending.then(async () => {
      if (this.#disposed || this.#blocked) return
      try {
        await job()
      } catch (err) {
        this.#error(err)
      }
    })
    return this.#pending
  }
  async #pull() {
    const remote = await this.client.request<PageData>(this.path)
    if (this.#disposed || remote.revision < this.revision) return
    if (remote.archivedAt) {
      this.remember()
      this.#current = remote
      this.#blocked = true
      this.#state('archived')
      return
    }
    if (remote.revision > this.revision) {
      if (remote.snapshot && remote.snapshot !== this.#current.snapshot)
        await this.editor.apply(decode(remote.snapshot))
      if (this.#disposed) return
      if (this.#current.title !== remote.title) {
        if (this.#title.trim() === this.#current.title) this.#title = remote.title
        else if (this.#title.trim() !== remote.title) this.#other = remote.title
      }
      if (this.dirty) this.#content = this.editor.snapshot()
    }
    this.#current = remote
    this.#state(this.#other !== undefined ? 'conflict' : this.dirty ? 'pending' : 'ready')
  }
  pull() {
    return this.#serial(async () => {
      await this.#pull()
      if (this.dirty) await this.#save()
    })
  }
  async #save() {
    if (this.readonlyView || this.#blocked || this.#disposed || this.#other !== undefined) return
    for (let attempt = 0; attempt < 4 && this.dirty; attempt++) {
      this.#state('saving')
      this.remember()
      await Promise.all([...this.#assets].map(([key, asset]) => this.putBlob(key, asset.blob)))
      if (this.#disposed) return
      const n = this.#dirty
      const content = this.#content
      if (!content) break
      const title = this.#title.trim()
      const snapshot = b64(content.data)
      const references = this.editor.references?.() ?? this.#current.references
      const body = { revision: this.revision, title, snapshot, plainText: content.plainText, references }
      try {
        const ack = await this.client.request<Saved>(this.path, {
          method: 'PUT',
          body: JSON.stringify(body)
        })
        if (this.#disposed) return
        this.#current = { ...this.#current, ...body, ...ack }
        this.#ack = n
        this.#retries = 0
        // Keep the input verbatim. Saving during a pause after a space must
        // not join the next word to the previous one or interrupt composition.
        this.remember()
      } catch (err) {
        if (!(err instanceof RequestError) || err.code !== 'stale_document' || attempt === 3) throw err
        await this.#pull()
        if (this.#other !== undefined || this.#blocked || this.#disposed) return
      }
    }
    this.#state(this.dirty ? 'pending' : 'ready')
    if (this.dirty) this.#timer = setTimeout(() => void this.flush(), 300)
  }
  flush() {
    clearTimeout(this.#timer)
    return this.#serial(() => this.#save()).then(() => !this.dirty && !this.#blocked)
  }
  async putBlob(key: string, blob: Blob) {
    if (this.readonlyView || this.#blocked || this.#disposed) throw Error('read_only')
    const asset = this.#assets.get(key) ?? { blob }
    if (asset.promise) return asset.promise
    this.#assets.set(key, asset)
    const form = new FormData()
    form.set('file', blob, blob instanceof File ? blob.name : 'attachment')
    const root = this.path.slice(0, this.path.lastIndexOf('/documents/'))
    asset.promise = this.client
      .request(root + '/files?documentAsset=' + encodeURIComponent(key), { method: 'POST', body: form })
      .then(
        () => {
          this.#assets.delete(key)
        },
        (e) => {
          asset.promise = undefined
          this.#error(e)
          throw e
        }
      )
    return asset.promise
  }
  dispose() {
    clearTimeout(this.#timer)
    this.remember()
    this.#disposed = true
    this.#assets.clear()
  }
}
