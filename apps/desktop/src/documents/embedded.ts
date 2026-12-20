import { Id, type AiboClient } from '@aibo/protocol'
import { mountDocument, type DocumentHandle } from '@aibo/canvas-bridge'
import { decode, DocumentSync, readDraft, type Link, type PageData, type SaveState } from './sync'
import { loadAsset } from './files'

type Options = {
  parentId: string
  client: AiboClient
  path: string
  scope: string
  project: string
  readOnly: boolean
  lifetime: AbortSignal
  documents: () => Link[]
  open: (id: string) => void
  notify: (message: string) => void
  children: Set<DocumentSync>
}

// BlockSuite replaces a block when the user collapses a synced card. Recover
// failed saves by the authorized target, including when opened directly. A
// second visible card must not clear another editor's in-flight checkpoint.
const prefix = (scope: string, id: string) => 'aibo:included:' + JSON.stringify([scope, id]) + ':'
const live = new Set<string>()
export async function restoreSession(
  sync: DocumentSync,
  cache: { store: Storage; key: string } | undefined,
  scope: string,
  id: string
) {
  if (!cache) return sync.start()
  const { key, store } = cache
  const saved = new Map<string, string>()
  const copies: string[] = []
  try {
    const start = prefix(scope, id)
    for (let n = 0; n < store.length; n++) {
      const k = store.key(n)
      if (!k?.startsWith(start) || live.has(k) || k === key) continue
      const prior = store.getItem(k)
      const checkpoint = readDraft(store, k)
      if (!prior || !checkpoint) continue
      saved.set(k, prior)
      copies.push(checkpoint.snapshot)
    }
  } catch {}
  await sync.start(readDraft(store, key), copies)
  if (sync.dirty) return
  for (const [k, prior] of saved) {
    try {
      if (store.getItem(k) === prior) store.removeItem(k)
    } catch {}
  }
}

const refreshLinks = new WeakMap<Element, () => void>()

// The outer document contains the reference only. Each visible child uses
// the project's normal access checks, Y.Doc, revision queue and asset store.
export function linkedPage(options: Options) {
  const {
    parentId,
    client,
    path,
    scope,
    project,
    readOnly,
    lifetime,
    documents,
    open,
    notify,
    children
  } = options
  const closing = new Map<string, Promise<void>>()
  return async (element: HTMLElement, targetId: string, local: AbortSignal) => {
    const signal = AbortSignal.any([lifetime, local])
    const allowed = () =>
      !signal.aborted &&
      targetId !== parentId &&
      Id.safeParse(targetId).success &&
      documents().some((doc) => doc.id === targetId)
    if (!allowed()) throw Error('연결된 문서를 열 수 없습니다.')
    const key = prefix(scope, targetId) + crypto.randomUUID()
    if (closing.has(targetId)) await closing.get(targetId)
    if (signal.aborted) return
    const detail = path + '/documents/' + encodeURIComponent(targetId)
    const first = await client.request<PageData>(detail, { signal })
    if (signal.aborted) return
    if (!allowed() || first.id !== targetId || first.archivedAt)
      throw Error('연결된 문서를 열 수 없습니다.')
    const wrap = document.createElement('section')
    wrap.dataset.aiboEmbedded = targetId
    wrap.ariaLabel = '포함된 문서'
    const note = document.createElement('div')
    note.role = 'status'
    note.hidden = true
    const content = document.createElement('div')
    content.className = 'dp-nested'
    wrap.append(content, note)
    element.append(wrap)
    let cache
    try {
      if (!readOnly) cache = { store: window.sessionStorage, key }
    } catch {}
    let sync: DocumentSync | undefined
    let editor: DocumentHandle | undefined
    let off: (() => void) | undefined
    let stopped = false
    function stop() {
      if (stopped) return
      stopped = true
      refreshLinks.delete(wrap)
      off?.()
      content.remove()
      const session = sync
      const handle = editor
      // A failed POST is waiting for a choice that has just disappeared.
      // Resolve that choice before waiting for the final save. A transfer
      // which is still in flight may finish in the original child store.
      handle?.dismissAttachmentRetries?.()
      if (!session) {
        handle?.destroy()
        return
      }
      session.remember()
      const finish = async () => {
        try {
          if (session.dirty && !(await session.flush()) && !lifetime.aborted)
            notify('포함한 문서를 저장하지 못했습니다. 이 창에서 원본을 다시 열어 확인하세요.')
        } finally {
          session.dispose()
          children.delete(session)
          handle?.destroy()
          live.delete(key)
          if (closing.get(targetId) === pending) closing.delete(targetId)
        }
      }
      const pending = Promise.resolve().then(finish)
      closing.set(targetId, pending)
    }
    function update(state: SaveState) {
      if (stopped || signal.aborted) return
      note.replaceChildren()
      const lost = state.phase === 'revoked' || state.phase === 'archived'
      wrap.ariaLabel = lost ? '포함된 문서' : '포함된 문서 · ' + (state.title || '제목 없음')
      note.hidden = !lost && !state.message && state.phase === 'ready'
      if (lost) {
        note.textContent =
          state.phase === 'archived' ? '휴지통에 있는 문서입니다.' : '문서를 볼 수 없습니다.'
        stop()
        return
      }
      if (state.phase === 'error') {
        note.textContent = state.message || '원본을 저장하지 못했습니다.'
        const retry = document.createElement('button')
        retry.textContent = '다시 시도'
        retry.onclick = () => void sync?.pull()
        note.append(retry)
      } else if (!note.hidden) {
        note.textContent = state.message || '원본에 저장 중…'
      }
    }
    signal.addEventListener(
      'abort',
      () => {
        stop()
        wrap.remove()
      },
      { once: true }
    )
    try {
      let choices = documents()
      const child = await mountDocument(content, {
        id: targetId,
        mode: 'page',
        nested: true,
        readOnly,
        documents: choices,
        snapshot: first.snapshot ? decode(first.snapshot) : undefined,
        initialText: first.plainText,
        getBlob: (key) => loadAsset(client, path, key, signal),
        onAttachment: (pending) => sync?.trackAttachment(pending),
        onAttachmentMoved: () => {
          if (!lifetime.aborted)
            notify('첨부할 문단이 사라져 원본 문서에서 가장 가까운 곳에 넣었습니다.')
        },
        putBlob: readOnly
          ? undefined
          : async (key, blob) => {
              if (!sync || stopped || signal.aborted) throw Error('editor_unavailable')
              await sync.putBlob(key, blob)
            },
        onChange(data, text) {
          // An upload started while visible can finish during stop(). Let
          // the owning session save that block until its final dispose().
          sync?.change(data, text)
        },
        onOpenDocument(id) {
          if (!stopped && documents().some((doc) => doc.id === id)) open(id)
        },
        onError() {
          if (!stopped) notify('포함한 문서의 편집 상태를 확인하세요.')
        }
      })
      if (stopped || signal.aborted) {
        child.destroy()
        return
      }
      editor = child
      const refresh = () => {
        const next = documents()
        if (next === choices) return
        choices = next
        child.setDocuments?.(next)
      }
      refreshLinks.set(wrap, refresh)
      refresh() // The board may have changed while the editor was mounting.
      const session = new DocumentSync(client, detail, first, child, update, readOnly, cache)
      sync = session
      if (cache) live.add(key)
      children.add(session)
      off = client.subscribe((event) => {
        if (stopped) return
        if (
          event.type === 'ws:ready' ||
          event.type === 'auth:notice' ||
          (event.type === 'board:changed' && event.projectId === project && event.blockId === targetId)
        )
          void session.pull()
      })
      window.addEventListener(
        'online',
        () => {
          if (!stopped) void session.pull()
        },
        { signal }
      )
      await restoreSession(session, cache, scope, targetId)
    } catch (e) {
      stop()
      wrap.remove()
      if (!signal.aborted) throw e
    }
  }
}

// Each visible card has its own BlockSuite workspace, even for duplicate targets.
linkedPage.refresh = (root: HTMLElement | null) => {
  root?.querySelectorAll('[data-aibo-embedded]').forEach((wrap) => refreshLinks.get(wrap)?.())
}
