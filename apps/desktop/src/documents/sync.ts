import type {
  DocumentMode,
  ReferenceLocation
} from '../../../../packages/canvas-bridge/src/document-types'
import { Id } from '@aibo/protocol'
export type { ReferenceLocation }
import { RequestError } from '../../../../packages/client/src/transport.ts'
import type { AiboClient } from '@aibo/protocol'
import { tr } from '@aibo/words'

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
  referenceLocations?: () => ReferenceLocation[]
}

// Excerpts are a navigation aid. Always preserve the underlying snapshot,
// even if a pasted document has invalid links or very large database rows.
export function linkIndex(ids: string[], hints?: ReferenceLocation[]) {
  const references = [...new Set(ids.filter((id) => Id.safeParse(id).success))].slice(0, 500)
  if (!hints) return { references }
  const allowed = new Set(references)
  const locations: ReferenceLocation[] = []
  let room = 256 * 1024 - 2
  const utf8 = new TextEncoder()
  for (const hint of hints) {
    if (locations.length === 500) break
    if (!allowed.has(hint.targetId) || /[\u0000-\u001f]/u.test(hint.blockId)) continue
    const cost = utf8.encode(JSON.stringify(hint)).length + (locations.length ? 1 : 0)
    if (cost > room) continue
    locations.push(hint)
    room -= cost
  }
  return { references, locations }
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
  // The title on which our local change was based. A pull that surfaces
  // a conflict must not implicitly accept the peer's new title as this base.
  #baseTitle: string
  #other?: string
  #timer?: ReturnType<typeof setTimeout>
  #dirty = 0
  #ack = 0
  #pending = Promise.resolve()
  #disposed = false
  #blocked = false
  #retries = 0
  #warning?: string
  #assets = new Map<string, Promise<void>>()
  #insertions = new Set<Promise<void>>()
  #uploads = new AbortController()

  constructor(
    private client: Pick<AiboClient, 'request'>,
    readonly path: string,
    first: PageData,
    private editor: Editor,
    private listener: (state: SaveState) => void,
    private readonly readonlyView: boolean,
    private draft?: { store: Cache; key: string },
    private children?: ReadonlySet<DocumentSync>
  ) {
    this.#current = first
    this.#baseTitle = this.#title = first.title
    this.#state(first.archivedAt ? 'archived' : 'ready')
  }
  get dirty(): boolean {
    return (
      this.#dirty !== this.#ack ||
      this.#assets.size > 0 ||
      this.#insertions.size > 0 ||
      (!!this.children?.size && [...this.children].some((child) => child.dirty))
    )
  }
  get revision() {
    return this.#current.revision
  }
  get title() {
    return this.#title
  }
  get #locked() {
    return this.readonlyView || this.#blocked || !!this.#current.archivedAt || this.#disposed
  }
  #state(phase: SaveState['phase'], message?: string) {
    const { revision, updatedAt, template, backlinks, references } = this.#current
    if (this.#current.archivedAt && phase !== 'revoked') phase = 'archived'
    if (phase === 'ready' && this.#insertions.size) phase = 'saving'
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
    this.children?.forEach((child) => child.remember())
    if (!this.draft || this.#disposed || this.readonlyView) return
    try {
      const { store, key } = this.draft
      if (this.#dirty === this.#ack) {
        store.removeItem(key)
        return
      }
      if (!this.#content) return
      const local: Local = {
        revision: this.revision,
        title: this.#title,
        baseTitle: this.#baseTitle,
        snapshot: b64(this.#content.data)
      }
      store.setItem(key, JSON.stringify(local))
      this.#warning = undefined
    } catch {
      this.#warning = tr(
        "There isn't enough room to keep it in this tab. Leave the window open until it is saved."
      )
    }
  }
  async start(local?: Local, included: string[] = []) {
    if (this.readonlyView || this.#current.archivedAt) return
    for (const snapshot of included) await this.editor.apply(decode(snapshot))
    if (local) {
      await this.editor.apply(decode(local.snapshot))
      if (local.title.trim() !== local.baseTitle) {
        this.#title = local.title
        if (local.baseTitle !== this.#current.title && local.title.trim() !== this.#current.title) {
          this.#baseTitle = local.baseTitle
          this.#other = this.#current.title
        }
      }
    }
    if (local || included.length || !this.#current.snapshot) {
      this.#content = this.editor.snapshot()
      this.#changed()
      await this.flush()
    }
  }
  rename(title: string) {
    if (this.#locked || this.#title === title) return
    this.#title = title
    // Metadata-only edits must include all content already merged into Y.Doc.
    this.#content = this.editor.snapshot()
    this.#changed()
  }
  change(data: Uint8Array, plainText: string) {
    if (this.#locked) return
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
    this.#baseTitle = this.#current.title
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
        ? tr('The document or an attachment is over the limit. Keep it as a file or make it smaller.')
        : this.#dirty !== this.#ack
          ? tr("Couldn't save your changes. Check the connection and try again.")
          : tr("Couldn't get other people's changes.")
    )
    if (retryable && this.#dirty !== this.#ack && this.#retries < 4) {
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
      // A later board change can restore this document. Keep accepting pulls
      // while writes are disabled. Preserve the last applied snapshot and
      // title as the merge base until that happens.
      this.#current = {
        ...this.#current,
        revision: remote.revision,
        updatedAt: remote.updatedAt,
        archivedAt: remote.archivedAt
      }
      this.#state('archived')
      return
    }
    if (remote.revision > this.revision) {
      if (remote.snapshot && remote.snapshot !== this.#current.snapshot)
        await this.editor.apply(decode(remote.snapshot))
      if (this.#disposed) return
      if (this.#current.title !== remote.title) {
        if (this.#title.trim() === this.#baseTitle) this.#title = remote.title
        if (this.#title.trim() === remote.title) {
          this.#baseTitle = remote.title
          this.#other = undefined
        } else this.#other = remote.title === this.#baseTitle ? undefined : remote.title
      }
      this.#content = this.#dirty !== this.#ack ? this.editor.snapshot() : undefined
    }
    this.#current = remote
    if (this.#other !== undefined) this.remember()
    this.#state(this.#other !== undefined ? 'conflict' : this.#dirty !== this.#ack ? 'pending' : 'ready')
  }
  pull() {
    return this.#serial(async () => {
      await this.#pull()
      if (this.#dirty !== this.#ack) await this.#save()
    })
  }
  async #save() {
    if (this.#locked || this.#other !== undefined) return
    for (let attempt = 0; attempt < 4 && this.#dirty !== this.#ack; attempt++) {
      this.#state('saving')
      this.remember()
      const n = this.#dirty
      const content = this.#content
      if (!content) break
      const title = this.#title.trim()
      const snapshot = b64(content.data)
      try {
        const index = linkIndex(
          this.editor.references?.() ?? this.#current.references,
          this.editor.referenceLocations?.()
        )
        const body = { revision: this.revision, title, snapshot, plainText: content.plainText, ...index }
        const ack = await this.client.request<Saved>(this.path, {
          method: 'PUT',
          body: JSON.stringify(body)
        })
        if (this.#disposed) return
        this.#current = { ...this.#current, ...body, ...ack }
        this.#baseTitle = title
        this.#ack = n
        this.#retries = 0
        // Keep the input verbatim. Saving during a pause after a space must
        // not join the next word to the previous one or interrupt composition.
        this.remember()
      } catch (err) {
        if (!(err instanceof RequestError) || err.code !== 'stale_document' || attempt === 3) throw err
        await this.#pull()
        if (this.#other !== undefined || this.#locked) return
      }
    }
    this.#state(this.#dirty !== this.#ack ? 'pending' : 'ready')
    if (this.#dirty !== this.#ack) this.#timer = setTimeout(() => void this.flush(), 300)
  }
  async flush(): Promise<boolean> {
    clearTimeout(this.#timer)
    // A file POST is only the first part of the command. The editor still
    // needs to decode the asset and commit its reference to the Y.Doc.
    const writes = this.children
      ? [...this.children].filter((child) => child.dirty).map((child) => child.flush())
      : []
    const [, ...included] = await Promise.all([this.#serial(() => this.#save()), ...writes])
    // Neither a slow attachment nor an unanswered retry should block a
    // concurrent text save. Flush again for the newly inserted block.
    if (this.#insertions.size) {
      await Promise.all([...this.#insertions])
      await this.#serial(() => this.#save())
    }
    return !this.dirty && !this.#blocked && !this.#current.archivedAt && included.every(Boolean)
  }
  trackAttachment(pending: Promise<void>) {
    if (this.#locked) return
    this.#insertions.add(pending)
    if (this.#other === undefined) this.#state('saving')
    void pending.then(() => {
      this.#insertions.delete(pending)
      if (!this.#blocked && !this.#disposed && this.#other === undefined && !this.dirty)
        this.#state('ready')
    })
  }
  async putBlob(key: string, blob: Blob) {
    if (this.#locked) throw Error('read_only')
    const pending = this.#assets.get(key)
    if (pending) return pending
    const form = new FormData()
    form.set('file', blob, blob instanceof File ? blob.name : 'attachment')
    const root = this.path.slice(0, this.path.lastIndexOf('/documents/'))
    // The editor inserts the block only after this succeeds. It owns the
    // retry/cancel choice. Autosave and reconnect never resubmit a file.
    const upload = this.client
      .request<void>(root + '/files?documentAsset=' + encodeURIComponent(key), {
        method: 'POST',
        body: form,
        signal: this.#uploads.signal
      })
      .finally(() => this.#assets.delete(key))
    this.#assets.set(key, upload)
    return upload
  }
  dispose() {
    clearTimeout(this.#timer)
    this.remember()
    this.#disposed = true
    this.#uploads.abort()
    this.#assets.clear()
    this.#insertions.clear()
  }
}
