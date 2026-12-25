import {
  BlockComponent,
  BlockViewExtension,
  EditorHost,
  html,
  nothing,
  styleMap,
  literal
} from '#blocksuite'
import { tr } from '@aibo/words'
import {
  details,
  field,
  isGlass,
  labels,
  making,
  research,
  sources,
  windowKind,
  type Source
} from '../src/cards.ts'
import { lastLine, sheet } from './glass.ts'
import { markdown } from './markdown.ts'
import { drawMap } from './map.ts'
import { type CardModel, kinds } from './models.ts'

class BoardView extends BlockComponent {
  override renderBlock() {
    return this.model.children.length ? this.renderChildren(this.model) : nothing
  }
}

const icons = {
  material: 'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4',
  live_ref: 'M9 15l6-6 M8 10l-3 3a4 4 0 0 0 6 6l3-3 M10 8l3-3a4 4 0 0 1 6 6l-3 3',
  anchor: 'M12 2C11 9 9 11 2 12C9 13 11 15 12 22C13 15 15 13 22 12C15 11 13 9 12 2Z',
  artifact: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M8 5l9 5'
}
const openText = {
  material: tr('Open'),
  live_ref: tr('See original'),
  anchor: tr('See session'),
  artifact: tr('Preview')
}
const glyph = (path: string, size = 15) =>
  html`<svg width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true"><path d=${path} /></svg>`
const viewIcon = 'M3 4h18v16H3z M3 9h18 M9 9v11'
const growIcon = 'M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7'
const windowNames = { session: tr('Session'), page: tr('Web page'), file: tr('File') }
const closeIcon = 'M6 6l12 12M18 6L6 18'
const removeIcon = 'M3 6h18m-13 0V3h8v3M5 6l1 15h12l1-15m-9 4v7m4-7v7'
function pages(all: Source[]) {
  return html`<div class="pages">
    ${all.map(
      (page) =>
        html`<button
          type="button"
          title=${page.title}
          data-link=${JSON.stringify({ kind: 'page', url: page.url })}
        >
          <span class="shot"
            >${
              page.image
                ? html`<img
                    src=${page.image}
                    alt=""
                    loading="lazy"
                    draggable="false"
                    @load=${(e: Event) => {
                      const img = e.target as HTMLImageElement
                      img.toggleAttribute('data-icon', img.naturalWidth < img.naturalHeight * 1.1)
                    }}
                  />`
                : new URL(page.url).hostname.replace(/^www\./, '')[0].toUpperCase()
            }</span
          >
          <span>${page.title}</span>
        </button>`
    )}
  </div>`
}

class CardView extends BlockComponent<CardModel> {
  // The end of a page only fades when there is more of it.
  override updated(changes: Parameters<BlockComponent['updated']>[0]) {
    super.updated(changes)
    const text = this.querySelector('.md')
    text?.parentElement!.toggleAttribute('data-fits', text.scrollHeight <= text.clientHeight + 2)
  }
  private unfolded = false
  private unfold = (event: Event) => {
    event.stopPropagation()
    this.unfolded = !this.unfolded
    this.requestUpdate()
  }
  override renderBlock() {
    const card = this.model.card
    const map = research(card)
    // A finished research folds into its page. Until then the map is the page.
    const written = !!field(card, 'text')
    const open =
      map && (this.unfolded || !written || map.state === 'looking' || map.state === 'weighing')
    const { anchorId, title, summary, ref, status, color } = details(card)
    const kind = card.cardType
    const [x, y, w, h] = this.model.deserializedXYWH
    // A screen Aibo built. Its address is given by the app around the board.
    const frame = card.payload.artifactType === 'view' && field(card, 'frame')
    // Drawn by the app around the board, which fills the slot.
    const running = windowKind(card)
    const now = making(card)
    const glass = isGlass(card)
    const screen = !!frame || (glass && card.payload.artifactType === 'view')
    const picture = kind === 'material' && field(card, 'image')
    const report = kind === 'artifact' && card.payload.artifactType === 'document'
    // Files and links describe themselves. Everything else is written text.
    const text = (report || (kind === 'material' && !card.payload.attachmentId)) && field(card, 'text')
    // The name of a memo is its first line. When that is a sentence, it is read below and not cut off above.
    const opens =
      kind === 'material' &&
      !card.payload.documentId &&
      title.length > 28 &&
      !!text &&
      text.startsWith(title)
    const cited = sources(card)
    const removeLabel = card.payload.documentId
      ? tr('Delete document')
      : running
        ? tr('Take off the canvas')
        : kind === 'anchor' || kind === 'live_ref'
          ? tr('Delete from the home only')
          : tr('Delete from the home')
    const waiting = field(card, 'status').startsWith('waiting_')
    const canClose = anchorId && field(card, 'status') === 'completed'
    const manifest = card.payload.manifest
    const canPromote =
      kind === 'artifact' && manifest && typeof manifest === 'object' && !Array.isArray(manifest)
    const vars = {
      '--x': x + 'px',
      '--y': y + 'px',
      '--w': w + 'px',
      '--h': h + 'px',
      '--accent': anchorId ? color : undefined
    }
    const remove = this.store.readonly
      ? nothing
      : html`<button type="button" title=${removeLabel} aria-label=${removeLabel} data-action="remove">
          ${glyph(running ? closeIcon : removeIcon)}
        </button>`
    return html`<article
      data-card-id=${card.id}
      data-kind=${kind}
      ?data-report=${report}
      ?data-view=${screen}
      data-making=${now ? (glass ? 'glass' : 'changing') : nothing}
      ?data-sketch=${glass && !now!.text}
      role=${glass ? 'group' : nothing}
      aria-busy=${glass ? 'true' : nothing}
      ?data-picture=${!!picture}
      data-window=${running ?? nothing}
      data-map=${open ? map.state : nothing}
      data-anchor=${anchorId ?? nothing}
      style=${styleMap(vars)}
      tabindex=${glass ? nothing : '0'}
      aria-label=${title}
    >
      <header
        title=${running ? windowNames[running] : kind === 'live_ref' ? ref : report ? tr('Report') : screen ? tr('View') : labels[kind]}
      >
        ${
          running
            ? html`<slot name=${'icon-' + card.id}>${glyph(viewIcon, 17)}</slot>`
            : glyph(screen ? viewIcon : icons[kind], 17)
        }
        <strong title=${title}>${opens ? nothing : title}</strong>
        ${status ? html`<small class=${waiting ? 'waiting' : ''}>${status}</small>` : nothing}
        ${
          map && written
            ? html`<button type="button" class="fold" aria-expanded=${!!open} @click=${this.unfold}>
                ${open ? tr('Fold') : tr('How it was found')}
              </button>`
            : nothing
        }
        ${running ? html`<slot name=${'tools-' + card.id}></slot>` : nothing}
        ${
          frame || running
            ? html`<button
                type="button"
                title=${running ? tr('Open in a tab') : tr('Show larger')}
                aria-label=${running ? tr('Open in a tab') : tr('Show larger')}
                data-action="open"
              >
                ${glyph(growIcon)}
              </button>`
            : nothing
        }
        ${
          glass
            ? html`<button
                type="button"
                title=${tr('Stop “{title}”', { title })}
                aria-label=${tr('Stop “{title}”', { title })}
                data-action="stop"
              >
                ${glyph(closeIcon)}
              </button>`
            : remove
        }
        ${glass ? nothing : html`<slot name=${'along-' + card.id}></slot>`}
      </header>
      ${
        glass
          ? sheet(now!, title, screen, w, h)
          : running
            ? html`<div class="pane">
                <slot name=${'window-' + card.id}></slot>
                <div class="glass"></div>
              </div>`
            : frame
              ? html`<iframe
                  src=${frame}
                  title=${title}
                  sandbox="allow-scripts allow-forms"
                  referrerpolicy="no-referrer"
                ></iframe>`
              : picture
                ? html`<img class="picture" src=${picture} alt="" draggable="false" />`
                : open
                  ? drawMap(map, title, !this.store.readonly)
                  : html`${text ? markdown(text, opens ? '' : title) : html`<p>${summary === title ? '' : summary}</p>`}
                    ${cited.length ? pages(cited) : nothing}`
      }
      ${now ? lastLine(now, !screen) : nothing}
      <footer>
        ${!this.store.readonly && canClose ? html`<button type="button" data-action="close">${tr('Close related tabs')}</button>` : nothing}
        ${!this.store.readonly && canPromote ? html`<button type="button" data-action="promote">${tr('Make it an app')}</button>` : nothing}
        ${frame || running || glass ? nothing : html`<button type="button" data-action="open">${openText[kind]}</button>`}
      </footer>
      ${this.store.readonly || open || glass || kind === 'anchor' ? nothing : html`<i class="grip" aria-hidden="true"></i>`}
    </article>`
  }
}

export function views() {
  for (const [tag, view] of [
    ['editor-host', EditorHost],
    ['aibo-board', BoardView],
    ['aibo-card', CardView]
  ] as const)
    if (!customElements.get(tag)) customElements.define(tag, view)
  return [
    BlockViewExtension('aibo:board', literal`aibo-board`),
    ...kinds.map((kind) => BlockViewExtension('aibo:' + kind, literal`aibo-card`))
  ]
}
