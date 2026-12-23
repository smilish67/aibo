// AFFiNE contributors, Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates.
// MIT (AFFiNE-LICENSE.txt). 2026-12-18 Aibo adaptation of A10 and A13 for a single local Store.
// Exact pinned source paths and changes: docs/ux/reference-implementation.md
import { DatabaseBlockDataSource } from '@blocksuite/affine/blocks/database'
import {
  DatabaseBlockModel,
  NoteBlockModel,
  NoteDisplayMode,
  TableBlockModel
} from '@blocksuite/affine/model'
import { DocModeProvider } from '@blocksuite/affine/shared/services'
import { LifeCycleWatcher, type BlockStdScope } from '@blocksuite/std'
import { GfxController } from '@blocksuite/std/gfx'
import { Text, type BlockModel, type Store } from '@blocksuite/store'
import { Text as YText } from 'yjs'
import { tr } from '@aibo/words'
import type { ReferenceLocation } from '../src/document-types.ts'

function clip(value: string, limit: number) {
  return value
    .slice(0, limit)
    .replace(/[\uD800-\uDBFF]$/, '')
    .toWellFormed()
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 256 && id.isWellFormed()
}

// A reference is a formatted placeholder. Keep only the surrounding source text,
// without copying a linked document's title or content into another document.
function readText(text: Text | YText, targets?: Set<string>) {
  let preview = ''
  for (const delta of text.toDelta()) {
    const id = delta.attributes?.reference?.pageId
    const linked = typeof id === 'string' && id.length > 0
    if (linked) targets?.add(id)
    if (preview.length < 512) {
      const part = linked ? tr('Linked document') : typeof delta.insert === 'string' ? delta.insert : ''
      preview += part.slice(0, 512 - preview.length)
    }
  }
  return preview.trim()
}

function rowProperties(database: DatabaseBlockModel, row: BlockModel) {
  const source = new DatabaseBlockDataSource(database)
  return database.props.columns
    .filter((column) => column.id !== 'title' && column.type !== 'title')
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 50)
    .map((column) => {
      const name = clip(column.name, 128)
      // Use the same defaults, computed creation time and formatters as native cells.
      const raw = source.cellValueGet(row.id, column.id)
      const format = source.propertyMetaGet(column.type)?.config?.rawValue.toString
      let value = ''
      if (raw instanceof Text || raw instanceof YText) value = readText(raw)
      else if (raw != null && format) {
        try {
          value = format({ value: raw, data: column.data })
        } catch {
          // A damaged option list or out-of-range date must not break the index.
        }
      }
      return { name, value: typeof value === 'string' ? clip(value, 512) : '' }
    })
}

interface Source {
  block: BlockModel
  destination: BlockModel
  kind: ReferenceLocation['kind']
  previews: Map<string, { preview: string; cell?: Text }>
  database?: DatabaseBlockModel
}

// The source ID survives reordering. Two rows in one database can point to
// the same document while sharing a navigation destination.
function* sources(store: Store, onlyId?: string): Generator<Source, void> {
  const seen = new Set<string>()
  function* visit(
    block: BlockModel,
    note?: NoteBlockModel,
    database?: DatabaseBlockModel
  ): Generator<Source> {
    if (seen.has(block.id)) return
    seen.add(block.id)
    const embed =
      block.flavour === 'affine:embed-linked-doc' || block.flavour === 'affine:embed-synced-doc'
    if (onlyId === undefined || onlyId === block.id) {
      const previews: Source['previews'] = new Map()
      if (embed) {
        const { pageId } = block.props as { pageId?: unknown }
        if (typeof pageId === 'string' && pageId)
          previews.set(pageId, { preview: tr('Linked document') })
      } else {
        function scan(value: unknown, title = '') {
          if (!(value instanceof Text || value instanceof YText)) return
          const cell = block instanceof TableBlockModel && value instanceof Text ? value : undefined
          const targets = new Set<string>()
          const preview = readText(value, targets)
          for (const id of targets)
            if (!previews.has(id))
              previews.set(id, { preview: clip(title || preview || tr('Linked document'), 256), cell })
          return preview
        }
        const title = scan(block.text)
        if (block instanceof TableBlockModel) {
          for (const cell of Object.values(block.props.cells)) scan(cell.text)
        }
        if (database) {
          const cells = database.props.cells[block.id]
          if (cells) for (const column of database.props.columns) scan(cells[column.id]?.value, title)
        }
      }
      previews.delete(store.id)
      if (previews.size)
        yield {
          block,
          previews,
          database,
          destination: note ?? database ?? block,
          kind: note ? 'note' : database ? 'database' : 'block'
        }
    }
    if (embed) return
    if (block instanceof NoteBlockModel && block.props.displayMode === NoteDisplayMode.EdgelessOnly)
      note = block
    for (const child of block.children)
      yield* visit(child, note, block instanceof DatabaseBlockModel ? block : undefined)
  }
  if (store.root) yield* visit(store.root)
}

export function referenceContext(store: Store, lifetime: AbortSignal) {
  let active: BlockStdScope | undefined
  let highlight: Animation | undefined
  class ReferenceView extends LifeCycleWatcher {
    static override key = 'aibo-reference-view'
    override mounted() {
      if (this.std.store === store) active = this.std
    }
    override unmounted() {
      if (active !== this.std) return
      active = undefined
      highlight?.cancel()
      highlight = undefined
    }
  }

  function references() {
    const ids = new Set<string>()
    if (!lifetime.aborted)
      for (const source of sources(store)) for (const id of source.previews.keys()) ids.add(id)
    return Array.from(ids)
  }

  function referenceLocations() {
    const result: ReferenceLocation[] = []
    if (lifetime.aborted) return result
    for (const { block, previews, kind, database } of sources(store)) {
      if (!validId(block.id)) continue
      const properties = database && rowProperties(database, block)
      for (const [targetId, { preview }] of previews) {
        result.push({
          targetId,
          blockId: block.id,
          kind,
          preview,
          ...(properties?.length ? { properties } : {})
        })
        if (result.length === 500) return result
      }
    }
    return result
  }

  async function focusReference(location: ReferenceLocation) {
    const std = active
    if (!std || lifetime.aborted || !std.host.isConnected) return false
    const { targetId, blockId, kind } = location
    if (!validId(blockId)) return false
    if (std.get(DocModeProvider).getEditorMode() !== (kind === 'note' ? 'edgeless' : 'page'))
      return false
    // Allow the just-mounted native root to finish its initial viewport fit.
    await new Promise(requestAnimationFrame)
    if (std !== active || !std.host.isConnected || !std.host.clientHeight) return false
    const source = sources(store, blockId).next().value
    if (!source || source.kind !== kind) return false
    const position = source.previews.get(targetId)
    if (!position) return false
    const destination = source.destination
    if (destination instanceof NoteBlockModel) {
      const viewport = std.get(GfxController).viewport
      if (viewport.locked) return false
      viewport.setViewportByBound(destination.elementBound, [0.15, 0.1, 0.15, 0.1])
      await new Promise(requestAnimationFrame)
      if (std !== active || store.getBlock(blockId)?.model !== source.block) return false
    }
    const view = std.view.getBlock(destination.id)
    if (!view?.isConnected || view.model !== destination || !std.host.contains(view)) return false
    // The table wrapper spans the page, including the horizontal scroller.
    // Match by the native text object, never a selector built from a stored ID.
    const target =
      destination instanceof TableBlockModel
        ? Array.from(view.querySelectorAll<HTMLElement & { text?: Text }>('affine-table-cell'))
            .find((cell) => position.cell && cell.text?.yText === position.cell.yText)
            ?.querySelector('td')
        : view
    if (!target?.getClientRects().length) return false
    if (kind !== 'note')
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    highlight?.cancel()
    const ring = { outline: '2px solid #589bff', outlineOffset: '2px' }
    highlight = target.animate(
      [ring, { ...ring, offset: 0.65 }, { outline: '2px solid transparent', outlineOffset: '2px' }],
      { duration: 2500, id: 'aibo-reference' }
    )
    return true
  }
  return { watcher: ReferenceView, references, referenceLocations, focusReference }
}
