import { FeatureFlagService, EmbedIframeService } from '@blocksuite/affine/shared/services'
import {
  DatabaseBlockModel,
  NoteBlockModel,
  NoteDisplayMode,
  TableBlockModel
} from '@blocksuite/affine/model'
import { SurfaceBlockModel } from '@blocksuite/affine/blocks/surface'
import { Text, type BlockModel, type Store, type YBlock } from '@blocksuite/store'
import * as Y from 'yjs'
import { Told, tr } from '@aibo/words'
import { boardDocument } from '../engine/document.ts'
import type { DocumentOptions } from '../src/document-types.ts'
import { stores } from './extensions.ts'
import { registerAttachments } from './attachments.ts'

export const maxFileSize = 32 * 1024 * 1024 // Core multipart upload limit
const remote = Symbol('remote')

export function pageNote(store: Store) {
  const note = store.root?.children.find(
    (block) =>
      block instanceof NoteBlockModel && block.props.displayMode !== NoteDisplayMode.EdgelessOnly
  )
  if (note) return note
  const id = store.addBlock('affine:note', {}, store.root!)
  return store.getBlock(id)!.model
}

function paragraphs(store: Store, parent: string, value: string, seed = false) {
  let index = 0
  for (const line of value.split(/\r\n?|\n/)) {
    store.addBlock(
      'affine:paragraph',
      { ...(seed ? { id: 'p-' + index++ } : {}), text: new Text(line) },
      parent
    )
  }
}

// Give two clients opening the same unsaved document a common Yjs ancestor.
// Only this throwaway seed uses the reserved client ID. Real edits always use
// the live document's random client ID.
function seed(id: string, initialText = '') {
  const doc = boardDocument(id)
  if (doc.meta) doc.meta.title = ''
  doc.spaceDoc.clientID = 0
  const store = doc.getStore({ extensions: stores.get('store') }).load()
  try {
    const root = store.addBlock('affine:page', { id: 'page', title: new Text() })
    store.addBlock('affine:surface', { id: 'surface' }, root)
    const note = store.addBlock('affine:note', { id: 'note', xywh: '[0,0,660,128]' }, root)
    paragraphs(store, note, initialText, true)
    return Y.encodeStateAsUpdate(doc.spaceDoc)
  } finally {
    store.dispose()
    doc.dispose()
  }
}

function plainText(store: Store) {
  const lines: string[] = []
  const visit = (block: BlockModel) => {
    if (block.text) lines.push(block.text.toString())
    if (block instanceof TableBlockModel) {
      const { rows, columns, cells } = block.props
      const byOrder = (a: { order: string }, b: { order: string }) =>
        a.order < b.order ? -1 : a.order > b.order ? 1 : 0
      const cols = Object.values(columns).sort(byOrder)
      for (const row of Object.values(rows).sort(byOrder))
        lines.push(
          cols.map((col) => cells[row.rowId + ':' + col.columnId]?.text.toString() ?? '').join('\t')
        )
    }
    if (block instanceof SurfaceBlockModel) {
      for (const element of block.elementModels) {
        if ('text' in element && element.text) lines.push(String(element.text))
      }
    }
    for (const key of ['title', 'name', 'caption'] as const) {
      const value = (block.props as Record<string, unknown>)[key]
      if (value && block !== store.root) lines.push(String(value))
    }
    if (block instanceof DatabaseBlockModel) {
      const { cells, columns } = block.props
      const fields = columns.filter((column) => column.type !== 'title')
      if (fields.length) lines.push(fields.map((column) => column.name).join('\t'))
      for (const row of block.children) {
        visit(row)
        const values = fields.map((column) => {
          const value = cells[row.id]?.[column.id]?.value
          if (value == null) return ''
          if (column.type === 'select' || column.type === 'multi-select') {
            const options = column.data.options
            const ids = Array.isArray(value) ? value : [value]
            return Array.isArray(options)
              ? options
                  .filter((option) => ids.includes(option?.id))
                  .map((option) => option.value)
                  .join(', ')
              : ''
          }
          return value instanceof Text || ['string', 'number', 'boolean'].includes(typeof value)
            ? String(value)
            : ''
        })
        if (values.some(Boolean)) lines.push(values.join('\t'))
      }
      return
    }
    block.children.forEach(visit)
  }
  if (store.root) visit(store.root)
  return lines.join('\n')
}

export function openDocument(
  options: DocumentOptions,
  signal: AbortSignal,
  retry: (blob: Blob) => Promise<boolean> | undefined
) {
  const { id, readOnly, onError } = options
  const doc = boardDocument(id)
  if (doc.meta) doc.meta.title = ''
  const y = doc.spaceDoc
  // Each workspace owns its own MemoryBlobSource. Keep BlockSuite's SHA-256
  // naming and await host persistence before creating a referencing block.
  const source = doc.workspace.blobSync.main
  const read = source.get.bind(source)
  const write = source.set.bind(source)
  source.readonly = readOnly
  source.get = async (key) => {
    if (signal.aborted || !/^[A-Za-z0-9_-]{43}=$/.test(key)) return null
    try {
      const cached = await read(key)
      if (cached || !options.getBlob || signal.aborted) return cached
      const blob = await options.getBlob(key)
      if (signal.aborted) return null
      if (!blob) return null
      const value = new Blob([blob], { type: blob.type })
      await write(key, value)
      return value
    } catch (error) {
      if (!signal.aborted) onError?.(error)
      return null
    }
  }
  source.set = async (key, blob) => {
    if (readOnly || signal.aborted) throw new Told(tr("Can't add the file."))
    if (blob.size > maxFileSize) throw new Told(tr('You can add files up to 32 MB.'))
    if (!/^[A-Za-z0-9_-]{43}=$/.test(key)) throw new Told(tr('Wrong file key.'))
    while (options.putBlob) {
      signal.throwIfAborted()
      try {
        await options.putBlob(key, blob)
        break
      } catch (error) {
        // The visible retry row already announces the failure. A second
        // host notification would cover its buttons on a narrow screen.
        signal.throwIfAborted()
        const choice = retry(blob)
        if (!choice) onError?.(error)
        if (!choice || !(await choice))
          throw new DOMException(tr('File transfer cancelled'), 'AbortError')
      }
    }
    signal.throwIfAborted()
    return write(key, new Blob([blob], { type: blob.type }))
  }

  // Drag previews, frame panels and surface references request filtered stores
  // through doc.getStore({query}). They need the exact same block schema.
  const extensions = [...stores.get('store'), EmbedIframeService]
  const getStore = doc.getStore
  const previews = new Set<Store>()
  doc.getStore = (settings = {}) => {
    const filtered = getStore({ extensions, ...settings, readonly: readOnly || settings.readonly })
    previews.add(filtered)
    return filtered
  }
  const store = doc.getStore({ id }).load()
  if (!readOnly && options.onAttachment)
    registerAttachments(store, {
      signal,
      track: options.onAttachment,
      move: options.onAttachmentMoved,
      fallback: () => pageNote(store)
    })
  signal.addEventListener(
    'abort',
    () => {
      for (const view of previews) view.dispose()
      doc.dispose()
    },
    { once: true }
  )

  const apply = (data: Uint8Array) => {
    if (signal.aborted) return
    // Never let a damaged or unrelated full snapshot partially mutate the
    // live store. The host contract exchanges full state, not deltas.
    const check = new Y.Doc()
    try {
      Y.applyUpdate(check, data)
      if (check.store.pendingStructs || check.store.pendingDs)
        throw new Told(tr('The edit history of the document is incomplete.'))
      const blocks = check.getMap<YBlock>('blocks')
      let roots = 0,
        surfaces = 0
      for (const [key, block] of blocks) {
        const flavour = block.get('sys:flavour')
        if (
          // BlockSuite uses block IDs inside generated selectors and styles.
          !/^[\p{L}\p{N}_.:-]{1,256}$/u.test(key) ||
          typeof flavour !== 'string' ||
          !store.schema.flavourSchemaMap.has(flavour) ||
          key !== block.get('sys:id')
        )
          throw new Told(tr("This block isn't supported."))
        if (flavour === 'affine:page') {
          if (store.root && store.root.id !== key)
            throw new Told(tr('The edit history of the document differs.'))
          roots++
        }
        if (flavour === 'affine:surface') surfaces++
      }
      if (roots !== 1 || surfaces !== 1) throw new Told(tr("Can't read the document."))
      // A pair of concurrent nested moves can introduce a cycle on merge.
      if (store.root) Y.applyUpdate(check, Y.encodeStateAsUpdate(y))
      const active = new Set<string>()
      const visited = new Set<string>()
      const validate = (id: string) => {
        if (visited.has(id)) return
        if (active.has(id)) throw new Told(tr("The blocks of the document don't fit together."))
        active.add(id)
        const block = blocks.get(id)
        if (block) {
          const children = block.get('sys:children')
          if (!(children instanceof Y.Array))
            throw new Told(tr("Can't read the inner blocks of the document."))
          children.forEach(validate)
        }
        visited.add(id)
        active.delete(id)
      }
      blocks.forEach((_, id) => validate(id))
    } finally {
      check.destroy()
    }
    Y.applyUpdate(y, data, remote)
  }
  apply(options.snapshot?.length ? options.snapshot : seed(id, options.initialText))
  store.resetHistory()
  const flags = store.get(FeatureFlagService)
  flags.setFlag('enable_callout', true)
  flags.setFlag('enable_ai_onboarding', false)
  flags.setFlag('enable_ai_chat_block', false)
  const snapshot = () => ({ data: Y.encodeStateAsUpdate(y), plainText: plainText(store) })
  let pending = false
  y.on('update', (_update, origin, _doc, transaction) => {
    if (
      readOnly ||
      !transaction.local ||
      origin === remote ||
      origin === 'aibo:layout' ||
      pending ||
      signal.aborted
    )
      return
    pending = true
    queueMicrotask(() => {
      pending = false
      if (signal.aborted) return
      try {
        const state = snapshot()
        options.onChange(state.data, state.plainText)
      } catch (error) {
        onError?.(error)
      }
    })
  })
  function insertText(value: string) {
    if (!value || signal.aborted || readOnly) return
    const note = pageNote(store)
    store.captureSync()
    store.transact(() => {
      const first = note.children[0]
      if (
        note.children.length === 1 &&
        first.flavour === 'affine:paragraph' &&
        !first.text?.length &&
        !first.children.length
      )
        store.deleteBlock(first)
      paragraphs(store, note.id, value)
    })
    store.captureSync()
  }
  return { store, apply, snapshot, insertText }
}
