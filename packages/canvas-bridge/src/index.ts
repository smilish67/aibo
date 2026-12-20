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
  onOpen?: (card: BoardCard) => void
  onGuide?: (point:{x:number;y:number})=>void
  onHighlight?: (anchorId: string | null) => void
  onCloseTabs?: (anchorId: string) => void
}

export interface BoardHandle {
  receive(event: AiboToCanvasEvent): void
  setCards(cards: BoardCard[]): void
  highlightAnchor(id: string | null): void
  destroy(): void
}

export async function mountBoard(container: HTMLElement, options: BoardOptions): Promise<BoardHandle> {
  const { mount } = await import('#engine')
  return mount(container, options)
}

export { mountDocument } from './editor.ts'
export type {
  DocumentChoice,
  DocumentMode,
  DocumentOptions,
  DocumentHandle,
  MountDocument
} from './document-types.ts'
