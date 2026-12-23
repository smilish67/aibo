// 2026-12-18 adaptation of AFFiNE's getMenus + insertDoc pattern by toeverything contributors (MIT).
// https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/modules/at-menu-config/services/index.ts
// Only authorized document metadata is supplied by the host. Never open a second workspace.
import { LinkedWidgetConfigExtension, type LinkedMenuGroup } from '@blocksuite/affine/widgets/linked-doc'
import {
  insertLinkedNode,
  RefNodeSlotsProvider,
  ReferenceNodeConfigExtension,
  type DocLinkClickedEvent
} from '@blocksuite/affine/inlines/reference'
import { DocDisplayMetaProvider, DocDisplayMetaService } from '@blocksuite/affine/shared/services'
import type { Store, ExtensionType } from '@blocksuite/store'
import { referenceContext } from './reference-locations.ts'
import { Subject } from 'rxjs'
import { computed, signal } from '@preact/signals-core'
import { tr } from '@aibo/words'
import type { DocumentOptions, DocumentChoice } from '../src/document-types.ts'

export function documentLinks(store: Store, options: DocumentOptions, lifetime: AbortSignal) {
  const docs = signal(new Map<string, string>())
  const clicks = new Subject<DocLinkClickedEvent>()
  const workspace = store.workspace
  const own = store.meta!
  function setDocuments(choices: DocumentChoice[]) {
    if (lifetime.aborted) return
    // Metadata only. The app owns the title and its revision.
    const current = choices.find((choice) => choice.id === store.id)
    if (current) own.title = current.title
    docs.value = new Map(choices.filter((choice) => choice.id !== store.id).map((d) => [d.id, d.title]))
    const metas = workspace.meta.docMetas
    metas.splice(
      0,
      metas.length,
      own,
      ...Array.from(docs.value, ([id, title]) => ({ id, title, tags: [], createDate: 0 }))
    )
    workspace.slots.docListUpdated.next()
  }
  setDocuments(options.documents ?? [])
  clicks.subscribe(({ pageId }) => {
    if (docs.value.has(pageId)) options.onOpenDocument?.(pageId)
  })
  lifetime.addEventListener('abort', () => clicks.complete(), { once: true })
  const icons = DocDisplayMetaService.icons
  const { watcher, ...references } = referenceContext(store, lifetime)
  const extensions: ExtensionType[] = [
    watcher,
    ReferenceNodeConfigExtension({ hidePopup: true, interactable: !!options.onOpenDocument }),
    {
      setup(di) {
        di.override(RefNodeSlotsProvider, () => ({ docLinkClicked: clicks }))
        di.override(DocDisplayMetaProvider, () => ({
          icon: (id) => computed(() => (docs.value.has(id) ? icons.linkedPage : icons.deleted)),
          title: (id) =>
            computed(() =>
              docs.value.has(id) ? docs.value.get(id) || tr('Untitled') : tr("A document you can't open")
            )
        }))
      }
    },
    LinkedWidgetConfigExtension({
      ...(!options.documents && !options.onOpenDocument && !options.onCreateDocument
        ? { ignoreSelector: '*' }
        : {}),
      autoFocusedItemKey(groups) {
        const items = groups[0]?.items
        return Array.isArray(items) ? (items[0]?.key ?? null) : null
      },
      getMenus(query, close, host, inlineEditor, signal) {
        const groups: LinkedMenuGroup[] = []
        const allowed = () => !lifetime.aborted && !signal.aborted && !store.readonly && host.isConnected
        const insert = (id: string) => {
          if (!allowed() || !docs.value.has(id)) return
          close()
          insertLinkedNode({ inlineEditor, docId: id })
        }
        const filtered = Array.from(docs.value).filter(([, title]) =>
          title.toLocaleLowerCase().includes(query.toLocaleLowerCase())
        )
        if (filtered.length)
          groups.push({
            name: tr('Link a document'),
            maxDisplay: 8,
            overflowText: tr('More'),
            items: filtered.map(([id, title]) => ({
              key: id,
              name: title || tr('Untitled'),
              icon: icons.linkedPage,
              action: () => insert(id)
            }))
          })
        const create = options.onCreateDocument
        let creating = false
        if (create)
          groups.push({
            name: tr('New document'),
            items: (['page', 'edgeless'] as const).map((mode) => ({
              key: 'new-' + mode,
              icon: mode === 'page' ? icons.page : icons.edgeless,
              name: tr('New {note} · {note2}', {
                note: mode === 'page' ? tr('page') : tr('canvas'),
                note2: query || tr('Untitled')
              }),
              async action() {
                if (!allowed() || creating) return
                creating = true
                try {
                  const choice = await create(query, mode)
                  if (!allowed()) return
                  setDocuments([...Array.from(docs.value, ([id, title]) => ({ id, title })), choice])
                  insert(choice.id)
                } catch (error) {
                  if (!lifetime.aborted) options.onError?.(error)
                } finally {
                  creating = false
                }
              }
            }))
          })
        return groups
      }
    })
  ]

  return { extensions, ...references, setDocuments }
}
