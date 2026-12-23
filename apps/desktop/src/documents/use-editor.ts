import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { mountDocument, type DocumentHandle, type DocumentMode } from '@aibo/canvas-bridge'
import { told, tr } from '@aibo/words'
import { useEvents, useHost, failure } from '../shared'
import { loadAsset } from './files'
import { linkedPage, restoreSession } from './embedded'
import {
  decode,
  DocumentSync,
  type Link,
  type PageData,
  type SaveState,
  type ReferenceLocation
} from './sync'
import type { CreateOptions } from './workspace'

export type Binding = {
  path: string
  p: string
  scope: string
  options: { id: string; mode?: DocumentMode; focus?: boolean; location?: ReferenceLocation }
  choices: Link[]
  current: MutableRefObject<DocumentSync | undefined>
  open: (id: string, mode?: DocumentMode, location?: ReferenceLocation) => void
  produce: (options: CreateOptions) => Promise<PageData>
  active: boolean
}
export function useEditor(props: Binding) {
  const { client, writable, notify } = useHost()
  const {
    options: { id },
    path,
    p,
    scope,
    current,
    choices,
    active
  } = props
  const [attempt, retry] = useState(0)
  const [state, show] = useState<SaveState>()
  const [error, fail] = useState<unknown>()
  const [mode, select] = useState<DocumentMode>(props.options.mode ?? 'page')
  const [primary, prefer] = useState<DocumentMode>('page')
  const [engine, set] = useState<DocumentHandle>()
  const [readonly, lock] = useState(true)
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const detail = path + '/documents/' + id
  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort
    const holder = document.createElement('div')
    holder.className = 'dp-mount'
    root.current!.append(holder)
    let handle: DocumentHandle | undefined
    let sync: DocumentSync | undefined
    const children = new Set<DocumentSync>()
    fail(undefined)
    show(undefined)
    set(undefined)
    lock(true)
    async function start() {
      const first = await client.request<PageData>(detail, { signal })
      if (signal.aborted) return
      const readOnly = !writable || !!first.archivedAt
      const mode = latest.current.options.mode ?? first.mode
      select(mode)
      prefer(first.mode)
      let cache
      try {
        if (!readOnly) cache = { store: window.sessionStorage, key: 'aibo:draft:' + scope + ':' + id }
      } catch {
        /* Recovery is unavailable in storage-restricted browsers. */
      }
      const editor = await mountDocument(holder, {
        id,
        mode,
        readOnly,
        snapshot: first.snapshot ? decode(first.snapshot) : undefined,
        initialText: first.plainText,
        documents: latest.current.choices,
        mountLinkedPage: linkedPage({
          parentId: id,
          client,
          path,
          project: p,
          scope,
          readOnly,
          lifetime: signal,
          children,
          documents: () => latest.current.choices,
          open: (target) => latest.current.open(target),
          notify
        }),
        getBlob: (key) => loadAsset(client, path, key, signal),
        onAttachment: (pending) => sync?.trackAttachment(pending),
        onAttachmentMoved: () => {
          if (!signal.aborted)
            notify(
              tr(
                'The paragraph for the attachment was gone, so it went to the nearest place in this document.'
              )
            )
        },
        putBlob: readOnly
          ? undefined
          : async (key, blob) => {
              if (!sync || signal.aborted) throw Error('editor_unavailable')
              return sync.putBlob(key, blob)
            },
        onChange(data, text) {
          if (!signal.aborted) sync?.change(data, text)
        },
        onModeChange(view) {
          if (!signal.aborted) select(view)
        },
        onError(problem) {
          if (signal.aborted) return
          const hint = told(problem) ? problem.message : failure(problem)
          notify(hint)
        },
        onOpenDocument: (id) => {
          if (!signal.aborted) latest.current.open(id)
        },
        onCreateDocument: readOnly
          ? undefined
          : async (title, mode) => {
              if (signal.aborted) throw Error('editor_closed')
              const page = await latest.current.produce({ title, mode })
              return { id: page.id, title: page.title }
            }
      })
      if (signal.aborted) {
        editor.destroy()
        return
      }
      handle = editor
      sync = new DocumentSync(client, detail, first, editor, show, readOnly, cache, children)
      current.current = sync
      await restoreSession(sync, cache, scope, id)
      if (signal.aborted) return
      lock(readOnly)
      set(editor)
    }
    void start().catch((e) => {
      if (signal.aborted) return
      sync?.dispose()
      if (current.current === sync) current.current = undefined
      handle?.destroy()
      handle = undefined
      fail(e)
    })
    const remember = () => sync?.remember()
    const unload = (e: BeforeUnloadEvent) => {
      if (!sync?.dirty) return
      sync.remember()
      e.preventDefault()
      e.returnValue = true
    }
    const redraw = () => {
      if (document.visibilityState === 'hidden') {
        remember()
        void sync?.flush()
      } else if (latest.current.active) void sync?.pull()
    }
    window.addEventListener('beforeunload', unload, { signal })
    window.addEventListener('pagehide', remember, { signal })
    window.addEventListener('online', () => void sync?.pull(), { signal })
    document.addEventListener('visibilitychange', redraw, { signal })
    return () => {
      abort.abort()
      if (current.current === sync) current.current = undefined
      sync?.dispose()
      handle?.destroy()
      holder.remove()
    }
  }, [client, detail, writable, attempt])
  // Branching on revision is done by DocumentSync, after any pending local write.
  useEvents((event) => {
    if (
      event.type === 'ws:ready' ||
      (event.type === 'board:changed' && event.projectId === p && (event.blockId === id || active))
    )
      void current.current?.pull()
  })
  useEffect(() => {
    if (engine) {
      const list = choices.filter((c) => c.id !== id)
      list.push({ id, title: state?.title ?? '' })
      engine.setDocuments?.(list)
      linkedPage.refresh(root.current)
    }
  }, [engine, choices, id, state?.title])
  useEffect(() => {
    if (active) void current.current?.pull()
    else void current.current?.flush()
  }, [active])
  // A document opened from trash was mounted with a read-only store.
  // After restoration, reload that store with the user's normal access.
  useEffect(() => {
    if (engine && readonly && writable && state?.phase === 'ready') retry((n) => n + 1)
  }, [engine, readonly, writable, state?.phase])
  const blocked = state?.phase === 'revoked' || state?.phase === 'archived'
  const seen = useRef<ReferenceLocation | undefined>(undefined)
  const destination = props.options.location
  useEffect(() => {
    if (!destination || seen.current === destination || !active || blocked || !engine?.focusReference)
      return
    const point = destination
    let done = false
    const frame = requestAnimationFrame(() => {
      engine.focusReference!(point)
        .catch(() => false)
        .then((found) => {
          if (done) return
          seen.current = point
          if (!found) notify(tr('Opened the original. The linked place has changed or was deleted.'))
        })
    })
    return () => {
      done = true
      cancelAnimationFrame(frame)
    }
  }, [destination, active, blocked, engine])
  const switching = useRef(false)
  async function switchTo(next: DocumentMode) {
    if (!active || blocked || !engine || switching.current || next === mode) return
    switching.current = true
    try {
      if (current.current?.dirty && !(await current.current.flush())) return
      await engine.setMode(next)
      select(next)
    } catch (e) {
      notify(failure(e))
    } finally {
      switching.current = false
    }
  }
  useEffect(() => {
    if (!active || !engine) return
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return
      if (
        event.target instanceof Element &&
        !event.target.closest('.dp-page') &&
        event.target !== document.body
      )
        return
      if (event.altKey && !event.shiftKey && event.code === 'KeyS' && !blocked) {
        event.preventDefault()
        void switchTo(mode === 'page' ? 'edgeless' : 'page')
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !event.altKey) {
        event.preventDefault()
        void current.current?.flush()
      }
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  })
  return {
    engine,
    root,
    state,
    error,
    mode,
    switchTo,
    primary,
    prefer,
    readOnly: readonly,
    restart: () => retry((n) => n + 1)
  }
}
