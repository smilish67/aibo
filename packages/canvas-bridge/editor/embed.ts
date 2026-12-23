// Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates. MIT, AFFiNE-LICENSE.txt.
// Adapted 2026-12-18 from AFFiNE E26 and BlockSuite 0.22.4 convertToEmbed / convertToCard.
// See docs/ux/embed-implementation.md for paths. Aibo owns the child store and its lifetime.
import { ViewExtensionProvider, type ViewExtensionContext } from '@blocksuite/affine/ext-loader'
import type { EmbedLinkedDocModel, EmbedSyncedDocModel } from '@blocksuite/affine/model'
import { DocDisplayMetaService } from '@blocksuite/affine/shared/services'
import {
  BlockComponent,
  BlockSelection,
  BlockViewExtension,
  TextSelection,
  type BlockStdScope
} from '@blocksuite/std'
import type { BlockModel, Store } from '@blocksuite/store'
import { html, nothing } from 'lit'
import { literal } from 'lit/static-html.js'
import { tr } from '@aibo/words'
import type { PageBookmark, viewPosition } from './page-position.ts'
import type { DocumentMode, DocumentOptions } from '../src/document-types.ts'

const linked = 'affine:embed-linked-doc'
const synced = 'affine:embed-synced-doc'
const scopes = new WeakMap<BlockStdScope, PageCards>()

function listed(store: Store, id: string) {
  if (!id || id === store.id) return
  return store.workspace.meta.docMetas.find((meta) => meta.id === id)
}

// Only the foreground page gets a mount callback. Filtered preview editors,
// edgeless notes and editors inside another embed render a compact reference.
class PageCards {
  private visible = new Set<PageCard>()
  private readonly observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const card = entry.target as PageCard
        if (entry.isIntersecting && entry.intersectionRatio > 0 && card.isConnected)
          this.visible.add(card)
        else if (this.visible.delete(card)) card.release()
      }
      this.refresh()
    },
    { threshold: [0, 0.001] }
  )

  constructor(
    readonly options: DocumentOptions,
    readonly editable: boolean,
    readonly position: ReturnType<typeof viewPosition>
  ) {
    document.addEventListener('visibilitychange', this.refresh)
  }

  watch(card: PageCard) {
    this.observer.observe(card)
  }

  unwatch(card: PageCard) {
    this.observer.unobserve(card)
    this.visible.delete(card)
    card.release()
    this.refresh()
  }

  prioritize(card: PageCard) {
    if (!this.visible.has(card)) return
    this.visible = new Set([card, ...this.visible])
    this.refresh()
  }

  readonly refresh = () => {
    const ready = document.hidden ? [] : [...this.visible].filter((card) => card.canMount)
    // A manually opened third card can be the one we are returning to.
    const pending = ready.find((card) =>
      this.position.isPendingChild(card.blockId, card.model.props.pageId)
    )
    if (pending && ready.indexOf(pending) >= 2) {
      this.prioritize(pending)
      return
    }
    const live = ready.slice(0, 2)
    for (const card of this.visible) if (!live.includes(card)) card.release()
    for (const card of live) void card.start()
  }

  dispose() {
    document.removeEventListener('visibilitychange', this.refresh)
    this.observer.disconnect()
    for (const card of this.visible) card.release()
    this.visible.clear()
  }
}

export function bindPageCards(
  std: BlockStdScope,
  options: DocumentOptions,
  mode: DocumentMode,
  position: ReturnType<typeof viewPosition>
) {
  const editable =
    mode === 'page' &&
    !std.store.readonly &&
    !options.nested &&
    !std.host.parentElement?.closest('editor-host')
  const cards = new PageCards(options, editable, position)
  scopes.set(std, cards)
  std.host.disposables.add(() => {
    scopes.delete(std)
    cards.dispose()
  })
}

function reveal(std: BlockStdScope, id: string) {
  std.selection.clear()
  requestAnimationFrame(() => {
    const card = std.view.getBlock(id)
    if (!card?.isConnected || card.closest('[hidden]')) return
    card.scrollIntoView({ block: 'nearest' })
    card.querySelector<HTMLButtonElement>('.aibo-card-switch')?.focus({ preventScroll: true })
  })
}

export function insertDocumentCard(
  std: BlockStdScope,
  id: string,
  pageNote: (store: Store) => BlockModel
) {
  const { store, selection } = std
  if (!scopes.get(std)?.editable || !listed(store, id) || !std.host.isConnected) return
  const selected = selection.find(TextSelection) ?? selection.find(BlockSelection)
  let anchor = selected && store.getModelById(selected.blockId)
  while (anchor && anchor.parent?.flavour !== 'affine:note') anchor = anchor.parent
  store.captureSync()
  store.transact(() => {
    const note = anchor?.parent ?? pageNote(store)
    const index = anchor ? note.children.indexOf(anchor) + 1 : note.children.length
    const blockId = store.addBlock(linked, { pageId: id }, note, index)
    reveal(std, blockId)
  })
  store.captureSync()
}

export function nestedPosition(container: HTMLElement, id: string) {
  return container.closest<PageCard>('aibo-page-card')?.positionFor(id)
}

class PageCard extends BlockComponent<EmbedLinkedDocModel | EmbedSyncedDocModel> {
  private cards?: PageCards
  private position?: PageBookmark
  private target?: string
  private controller?: AbortController
  private status: 'waiting' | 'loading' | 'ready' | 'failed' = 'waiting'

  positionFor(target: string) {
    if (target !== this.target || !this.controller || !this.canMount) return
    this.position = this.cards?.position.resumeChild(this.blockId, target)
    return this.position
  }

  private get eligible() {
    const { pageId, params } = this.model.props
    return (
      !!this.cards?.editable &&
      !!this.cards.options.mountLinkedPage &&
      !this.store.readonly &&
      !!listed(this.store, pageId) &&
      !params?.blockIds?.length &&
      !params?.elementIds?.length &&
      !params?.databaseId &&
      !params?.databaseRowId &&
      !params?.xywh &&
      this.model.parent?.flavour !== 'affine:surface'
    )
  }

  get canMount() {
    return (
      this.isConnected &&
      !!this.target &&
      this.target === this.model.props.pageId &&
      this.eligible &&
      !this.closest('[hidden]') &&
      this.status !== 'failed'
    )
  }

  override connectedCallback() {
    super.connectedCallback()
    this.contentEditable = 'false'
    this.cards = scopes.get(this.std)
    this.disposables.add(
      this.store.workspace.slots.docListUpdated.subscribe(() => {
        if (!this.eligible) this.stop()
        this.requestUpdate()
      })
    )
    // The inner editor has its own dispatcher. Keep its activation, selection
    // and input local, but let document-level key, clipboard and drag handlers run.
    for (const type of [
      'pointerdown',
      'click',
      'focusin',
      'dragstart',
      'dragenter',
      'dragover',
      'drop',
      'beforeinput',
      'compositionstart',
      'compositionupdate',
      'compositionend'
    ] as const) {
      this.disposables.addFromEvent(this, type, (event) => {
        event.stopPropagation()
        if (type === 'pointerdown' || type === 'focusin') {
          const nested =
            event.target instanceof Element && event.target.closest('editor-host') !== this.host
          this.cards?.position.enterCard({
            blockId: this.blockId,
            target: this.model.props.pageId,
            position: nested ? this.position : undefined
          })
          this.std.event.active = false
          if (this.selection.value.length) this.selection.clear()
        }
      })
    }
    this.disposables.add(() => this.stop())
    this.requestUpdate()
  }

  private stop() {
    if (!this.target) return
    this.target = undefined
    this.cards?.unwatch(this)
    this.status = 'waiting'
  }

  protected override updated() {
    const next =
      this.isConnected && this.flavour === synced && this.eligible ? this.model.props.pageId : undefined
    if (this.target === next) return
    this.stop()
    this.target = next
    if (next) this.cards?.watch(this)
  }

  release() {
    if (!this.controller) return
    const controller = this.controller
    this.controller = undefined
    this.position = undefined
    controller.abort()
    this.querySelector(':scope > .aibo-card-body')?.replaceChildren()
    this.status = 'waiting'
    this.requestUpdate()
  }

  async start() {
    const mount = this.cards?.options.mountLinkedPage
    const body = this.querySelector(':scope > .aibo-card-body')
    if (!mount || !body || !this.target || this.controller) return
    const container = document.createElement('div')
    body.replaceChildren(container)
    const controller = new AbortController()
    this.controller = controller
    this.status = 'loading'
    this.requestUpdate()
    try {
      await mount(container, this.target, controller.signal)
      if (controller.signal.aborted) return
      this.status = 'ready'
    } catch {
      if (controller.signal.aborted) return
      this.release()
      this.status = 'failed'
      this.cards?.refresh()
    }
    this.requestUpdate()
  }

  private convert() {
    if (!this.isConnected || !this.eligible || this.closest('[hidden]')) return
    const { store, model } = this
    const parent = model.parent
    if (!parent || store.getModelById(this.blockId) !== model) return
    const index = parent.children.indexOf(model)
    if (index < 0) return
    const { pageId, caption, params } = model.props
    const next = this.flavour === linked ? synced : linked
    this.stop()
    store.captureSync()
    store.transact(() => {
      const id = store.addBlock(
        next,
        { pageId, caption, ...(params && { params: { ...params } }) },
        parent,
        index
      )
      store.deleteBlock(model)
      reveal(this.std, id)
    })
    store.captureSync()
  }

  private show() {
    this.status = 'waiting'
    this.cards?.prioritize(this)
  }

  private renderStatus() {
    if (this.status === 'ready') return nothing
    const failed = this.status === 'failed'
    const message =
      this.status === 'loading'
        ? tr('Loading the document…')
        : html`
            ${failed ? tr("Can't open the document.") : nothing}
            <button type="button" @click=${this.show}>
              ${failed ? tr('Try again') : tr('How the document is shown')}
            </button>
          `
    return html`<div
      class="aibo-card-status"
      role="status"
      @keydown=${(event: KeyboardEvent) => event.stopPropagation()}
    >
      ${message}
    </div>`
  }

  override renderBlock() {
    const { pageId } = this.model.props
    const meta = listed(this.store, pageId)
    const title = meta ? meta.title || tr('Untitled') : tr("A document you can't open")
    const open = this.cards?.options.onOpenDocument
    const expanded = this.flavour === synced && this.eligible
    const icons = DocDisplayMetaService.icons
    return html`
      <div class="aibo-card-header" @keydown=${(event: KeyboardEvent) => event.stopPropagation()}>
        ${meta ? icons.linkedPage : icons.deleted}
        ${
          meta && open
            ? html`<button
                type="button"
                class="aibo-card-title"
                title=${title}
                @click=${() => listed(this.store, pageId) && open(pageId)}
              >
                ${title}
              </button>`
            : html`<span class="aibo-card-title">${title}</span>`
        }
        ${
          this.eligible
            ? html`<button class="aibo-card-switch" type="button" @click=${this.convert}>
                ${expanded ? tr('Show as a card') : tr('Edit in place')}
              </button>`
            : nothing
        }
      </div>
      ${
        expanded
          ? html`
              <div
                class="aibo-card-body"
                role="group"
                aria-label=${title}
                aria-busy=${this.status === 'loading'}
              ></div>
              ${this.renderStatus()}
            `
          : nothing
      }
    `
  }
}

export class PageCardViewExtension extends ViewExtensionProvider {
  override name = 'aibo-page-card'
  override effect() {
    super.effect()
    customElements.define('aibo-page-card', PageCard)
  }
  override setup(context: ViewExtensionContext) {
    super.setup(context)
    context.register([
      BlockViewExtension(linked, literal`aibo-page-card`),
      BlockViewExtension(synced, literal`aibo-page-card`)
    ])
  }
}
