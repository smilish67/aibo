import {
  BlockComponent,
  BlockViewExtension,
  EditorHost,
  html,
  nothing,
  styleMap,
  literal
} from '#blocksuite'
import { details, field, labels } from '../src/cards.ts'
import { type CardModel, kinds } from './models.ts'

class BoardView extends BlockComponent {
  override renderBlock() {
    return this.model.children.length
      ? this.renderChildren(this.model)
      : html`<p class="empty">아직 보드에 카드가 없습니다.</p>`
  }
}

const icons = {
  material: 'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4',
  live_ref: 'M9 15l6-6 M8 10l-3 3a4 4 0 0 0 6 6l3-3 M10 8l3-3a4 4 0 0 1 6 6l-3 3',
  anchor: 'M12 2C11 9 9 11 2 12C9 13 11 15 12 22C13 15 15 13 22 12C15 11 13 9 12 2Z',
  artifact: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M8 5l9 5'
}
const openText = { material: '열기', live_ref: '원본 보기', anchor: '세션 보기', artifact: '미리보기' }

class CardView extends BlockComponent<CardModel> {
  override renderBlock() {
    const card = this.model.card
    const { anchorId, title, summary, ref, status, color } = details(card)
    const kind = card.cardType
    const [x, y, w, h] = this.model.deserializedXYWH
    const report = kind === 'artifact' && card.payload.artifactType === 'document'
    const removeLabel = card.payload.documentId
      ? '문서 삭제'
      : kind === 'anchor' || kind === 'live_ref'
        ? '홈에서만 삭제'
        : '홈에서 삭제'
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
    return html`<article
      data-card-id=${card.id}
      data-kind=${kind}
      ?data-report=${report}
      data-anchor=${anchorId ?? nothing}
      style=${styleMap(vars)}
      tabindex="0"
      aria-label=${title}
    >
      <header>
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          stroke-width="1.65"
          stroke-linejoin="round"
          stroke-linecap="round"
        >
          <path d=${icons[kind]} />
        </svg>
        <span
          >${kind === 'live_ref' ? ref : report ? (card.personal ? '나만 보는 보고서' : '보고서') : labels[kind]}</span
        >
        ${status ? html`<small class=${waiting ? 'waiting' : ''}>${status}</small>` : nothing}
        ${
          this.store.readonly
            ? nothing
            : html`<button
                type="button"
                title=${removeLabel}
                aria-label=${removeLabel}
                data-action="remove"
              >
                <svg
                  aria-hidden="true"
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M3 6h18m-13 0V3h8v3M5 6l1 15h12l1-15m-9 4v7m4-7v7" />
                </svg>
              </button>`
        }
      </header>
      <strong title=${title}>${title}</strong>
      <p>${summary}</p>
      <footer>
        <button type="button" data-action="open">${openText[kind]} ↗</button>
        ${!this.store.readonly && canClose ? html`<button type="button" data-action="close">관련 탭 닫기</button>` : nothing}
        ${!this.store.readonly && canPromote ? html`<button type="button" data-action="promote">전역 앱 승격</button>` : nothing}
      </footer>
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
