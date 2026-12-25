import type { CardLink } from './cards.ts'
import type { BoardCard, AiboToCanvasEvent, CanvasToAiboEvent } from '@aibo/protocol'

export interface BoardOptions {
  projectId: string
  cards: BoardCard[]
  readOnly?: boolean
  mode?: 'page' | 'edgeless'
  emit: (event: CanvasToAiboEvent) => void
  onChange?: (cards: BoardCard[]) => void
  onSelectionPruned?: (cards: BoardCard[]) => void
  onRemove?: (cards: BoardCard[]) => void
  /** Ctrl+Z on the board or on a card. `again` is Ctrl+Y, or Ctrl+Z with Shift. */
  onUndo?: (again: boolean) => void
  onOpen?: (card: BoardCard) => void
  onGuide?: (point: { x: number; y: number }) => void
  /** A page, issue, channel or file inside the record of one request. */
  onLink?: (link: CardLink, card: BoardCard) => void
  /** Someone clicked into a window on the board. The app decides whether to let them in. */
  onEnter?: (card: BoardCard) => void
  /** The board or a card is on the move under whatever the app draws over it. */
  onMove?: () => void
  /** A double click on the bare board, in board coordinates. */
  onBlank?: (at: { x: number; y: number }) => void
  onZoom?: (scale: number) => void
  onHighlight?: (anchorId: string | null) => void
  onCloseTabs?: (anchorId: string) => void
  /** Stop what is being made in a pane of glass. */
  onStop?: (id: string) => void
}

export interface BoardHandle {
  /** A child of this with the slot `window-`, `icon-` or `tools-<card>` is drawn inside that card. */
  readonly host: HTMLElement
  receive(event: AiboToCanvasEvent): void
  setCards(cards: BoardCard[]): void
  highlightAnchor(id: string | null): void
  /** Bring a card into view without taking the keyboard. */
  reveal(id: string): void
  /** The card whose built screen this window is. */
  frame(source: MessageEventSource | null): string | undefined
  refresh(id: string): void
  /** Hand pointer and keyboard to the contents of a window, or take them back. */
  enter(id: string | null): void
  /** Bring all of a card into the free part of the board, smaller if it has to be. */
  show(id: string): Promise<void>
  /** The part of the board that can be seen, without what stands in front of it. */
  region(): { x: number; y: number; width: number; height: number } | undefined
  /** Board coordinates of a point in the window of the app. */
  at(point: { x: number; y: number }): { x: number; y: number }
  /** Zooming with the pointer over a built screen. */
  pinch(source: MessageEventSource | null, move: { by: number; x: number; y: number }): void
  zoom(action: 'in' | 'out' | 'reset' | 'fit'): void
  destroy(): void
}

export async function mountBoard(container: HTMLElement, options: BoardOptions): Promise<BoardHandle> {
  const { mount } = await import('#engine')
  return mount(container, options)
}

export { windowKind } from './cards.ts'
export type { CardLink, WindowKind } from './cards.ts'
export { mountDocument } from './editor.ts'
export type {
  DocumentChoice,
  DocumentMode,
  DocumentOptions,
  DocumentHandle,
  MountDocument
} from './document-types.ts'
