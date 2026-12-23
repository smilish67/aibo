import { viewPosition } from './page-position.ts'
import { controls } from './tools.ts'
import { BlockStdScope } from '@blocksuite/std'
import {
  DocModeExtension,
  FileSizeLimitProvider,
  LinkPreviewServiceIdentifier,
  ThemeExtensionIdentifier
} from '@blocksuite/affine/shared/services'
import { SlashMenuExtension } from '@blocksuite/affine/widgets/slash-menu'
import { Subject } from 'rxjs'
import type { DocumentMode, MountDocument } from '../src/document-types.ts'
import { maxFileSize, openDocument, pageNote } from './document.ts'
import { focusTextModel } from '@blocksuite/affine/rich-text'
import { Text } from '@blocksuite/store'
import { language, tr } from '@aibo/words'
import { documentLinks } from './links.ts'
import { bindPageCards, insertDocumentCard, nestedPosition } from './embed.ts'
import { conversions } from './adapters.ts'
import { views } from './extensions.ts'
import { localize } from './locale.ts'
import { installTheme } from './theme.ts'

export const mount: MountDocument = async (container, options) => {
  const lifetime = new AbortController()
  const root = document.createElement('section')
  root.className = 'aibo-document'
  root.lang = language()
  const viewport = document.createElement('div')
  const changes = new Subject<DocumentMode>()
  const bookmark = options.nested ? nestedPosition(container, options.id) : undefined
  const positions = {
    page: viewPosition(viewport, false, bookmark),
    edgeless: viewPosition(viewport, true)
  }
  let releaseView: (() => void) | undefined
  let active: BlockStdScope | undefined
  function reset() {
    releaseView?.()
    releaseView = undefined
    if (active) {
      active.event.active = false
      active.selection.clear()
    }
    for (const menu of document.querySelectorAll('affine-slash-menu')) {
      if (
        'context' in menu &&
        (menu.context as { std: BlockStdScope }).std.host.closest('.aibo-document') === root
      )
        menu.remove()
    }
    tools?.reset()
    active = undefined
    viewport.replaceChildren()
  }
  let tools: ReturnType<typeof controls> | undefined
  function destroy() {
    if (lifetime.signal.aborted) return
    reset()
    root.remove()
    lifetime.abort()
    changes.complete()
  }
  try {
    const { store, ...api } = openDocument(options, lifetime.signal, (blob) => tools?.retry(blob))
    const { extensions, ...links } = documentLinks(store, options, lifetime.signal)
    const { importFile, ...exports } = conversions(store, lifetime.signal)
    const theme = installTheme(container, root, lifetime.signal)
    let mode: DocumentMode | undefined
    let primary = options.mode
    // Adapted from AFFiNE's patchDocModeService (toeverything contributors, MIT).
    // https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/view-extensions/editor-view/doc-mode-service.ts
    // 2026-12-18: one local document and host-owned view controls.
    const modeExtension = DocModeExtension({
      getEditorMode: () => mode ?? null,
      setEditorMode: (next) => {
        void setMode(next)
          .then(() => options.onModeChange?.(next))
          .catch((error) => options.onError?.(error))
      },
      getPrimaryMode: () => primary,
      setPrimaryMode: (next) => changes.next((primary = next)),
      togglePrimaryMode: () => {
        changes.next((primary = primary === 'page' ? 'edgeless' : 'page'))
        return primary
      },
      onPrimaryModeChange: (handler) => changes.subscribe(handler)
    })
    tools = controls(root, importFile, (error) => options.onError?.(error))
    root.append(viewport)
    container.append(root)
    async function setMode(next: DocumentMode) {
      if (lifetime.signal.aborted || (next === mode && active)) return
      reset()
      mode = next
      if (root.closest('[hidden]')) return
      viewport.className = 'affine-' + mode + '-viewport'
      root.ariaLabel = mode === 'page' ? tr('Text of the document') : tr('Free canvas')
      const std = new BlockStdScope({
        store,
        extensions: [
          ...views.get(mode),
          modeExtension,
          ...extensions,
          ...tools!.extensions,
          {
            setup(di) {
              di.addImpl(ThemeExtensionIdentifier, () => ({
                getAppTheme: () => theme,
                getEdgelessTheme: () => theme
              }))
              di.override(FileSizeLimitProvider, () => ({ maxFileSize }))
              di.override(LinkPreviewServiceIdentifier, () => ({
                endpoint: '',
                setEndpoint() {},
                query: async () => ({})
              }))
            }
          }
        ]
      })
      active = std
      const config = std.get(SlashMenuExtension).config
      const items = config.items
      config.items = (ctx) => (typeof items === 'function' ? items(ctx) : items).map(localize)
      const editor = std.render()
      viewport.append(editor)
      bindPageCards(std, options, next, positions[next])
      await editor.updateComplete
      // A nested contenteditable is skipped in the native Tab order. The
      // default editor-host tab stop consumes Tab without placing a caret.
      if (options.nested && !store.readonly && next === 'page') {
        const body = editor.querySelector<HTMLElement>('affine-page-root')
        if (body) {
          editor.tabIndex = -1
          body.tabIndex = 0
        }
      }
      if (editor.isConnected) tools!.bind(std, next)
      if (editor.isConnected) releaseView = positions[next].bind(std)
    }
    // The desktop keeps inactive tabs mounted. Disconnecting the native view
    // releases its global keyboard dispatcher and body portals. Keep the same
    // store for background synchronization, history and later resumption.
    const visibility = new MutationObserver(() => {
      if (!mode || lifetime.signal.aborted) return
      if (root.closest('[hidden]')) {
        reset()
      } else if (!active) {
        void setMode(mode).catch((error) => options.onError?.(error))
      }
    })
    for (let el: HTMLElement | null = root; el; el = el.parentElement)
      visibility.observe(el, { attributes: true, attributeFilter: ['hidden'] })
    lifetime.signal.addEventListener('abort', () => visibility.disconnect(), { once: true })
    await setMode(options.mode)
    // AFFiNE / BlockSuite contributors, MIT. Host splits the title and handles IME.
    // https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/fragments/doc-title/src/doc-title.ts#L89-L132
    // 2026-12-18: support a separate Korean title field outside editor-host.
    async function focusStart(prepend?: string) {
      if (lifetime.signal.aborted || store.readonly || root.closest('[hidden]')) return
      if (mode !== 'page') {
        await setMode('page')
        if (lifetime.signal.aborted) return
        options.onModeChange?.('page')
      }
      if (!active || root.closest('[hidden]')) return
      positions.page.cancelRestore()
      const note = pageNote(store)
      const existing =
        prepend === undefined &&
        note.children.find((block) =>
          ['affine:paragraph', 'affine:list', 'affine:code'].includes(block.flavour)
        )
      const id = existing
        ? existing.id
        : store.addBlock('affine:paragraph', { text: new Text(prepend ?? '') }, note, 0)
      viewport.scrollTop = 0
      focusTextModel(active, id)
    }
    function insertText(value: string) {
      if (!root.closest('[hidden]')) api.insertText(value)
    }
    return {
      ...api,
      ...links,
      ...exports,
      insertText,
      focusStart,
      setMode,
      dismissAttachmentRetries: tools.dismissAttachmentRetries,
      destroy,
      insertDocumentCard(targetId) {
        if (active && !root.closest('[hidden]')) insertDocumentCard(active, targetId, pageNote)
      }
    }
  } catch (error) {
    destroy()
    throw error
  }
}
