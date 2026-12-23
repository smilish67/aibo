import '@aibo/words/test/page'
import { mount } from '../dist/editor.js'
import type { DocumentHandle, DocumentOptions } from '../src/document-types.ts'

const main = document.querySelector('main')!
const docs = [
  { id: 'parent', title: '본문' },
  { id: 'child', title: '연결된 페이지' }
]
const state = {
  parent: undefined as unknown as DocumentHandle,
  child: undefined as DocumentHandle | undefined,
  writes: 0,
  mounts: 0,
  aborts: 0,
  errors: 0,
  fail: false,
  pending: false,
  opened: '',
  restart,
  add,
  get host() {
    return main.querySelector('editor-host') as HTMLElement & {
      store: {
        getBlocksByFlavour(name: string): { model: { id: string } }[]
        addBlock(name: string, props: object, parent: string): string
        deleteBlock(model: object): void
      }
      selection: { value: unknown[] }
      range: {
        getSelectedBlockComponentsByRange(range: Range, options: { mode: 'flat' }): HTMLElement[]
      }
    }
  }
}
let saved: Uint8Array | undefined
const onError = () => {
  state.errors++
}
async function mountLinkedPage(element: HTMLElement, id: string, signal: AbortSignal) {
  state.mounts++
  let child: DocumentHandle | undefined
  signal.addEventListener(
    'abort',
    () => {
      state.aborts++
      child?.destroy()
      if (state.child === child) state.child = undefined
    },
    { once: true }
  )
  if (state.fail) throw Error('unavailable')
  if (state.pending) {
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    signal.throwIfAborted()
  }
  child = await mount(element, {
    id,
    mode: 'page',
    readOnly: false,
    nested: true,
    documents: docs,
    mountLinkedPage,
    snapshot: saved,
    initialText: 'Child only',
    onChange(data) {
      saved = data
    },
    onError
  })
  if (signal.aborted) child.destroy()
  else state.child = child
}
async function restart(mode: 'readOnly' | 'nested' | 'noHost' | 'normal' = 'normal') {
  const snapshot = state.parent?.snapshot().data
  state.parent?.destroy()
  const options: DocumentOptions = {
    id: 'parent',
    mode: 'page',
    readOnly: mode === 'readOnly',
    nested: mode === 'nested',
    snapshot,
    initialText: 'Outer only',
    documents: docs,
    onChange() {
      state.writes++
    },
    onError,
    ...(mode === 'noHost'
      ? {}
      : {
          mountLinkedPage,
          onOpenDocument(id: string) {
            state.opened = id
          }
        })
  }
  state.parent = await mount(main, options)
}
function add(pageId = 'child', params?: object, synced = true) {
  const store = state.host.store
  return store.addBlock(
    synced ? 'affine:embed-synced-doc' : 'affine:embed-linked-doc',
    { pageId, ...(params && { params }) },
    'note'
  )
}
declare global {
  interface Window {
    embed: typeof state
  }
}
await restart()
window.embed = state
