import type { BoardCard, CardType } from '@aibo/protocol'
import { isGlass } from '../src/cards.ts'
import {
  serializeXYWH,
  BlockSchemaExtension,
  defineBlockSchema,
  type Store,
  SurfaceSelectionExtension,
  GfxBlockElementModel,
  type GfxCompatibleProps
} from '#blocksuite'

const root = 'aibo:board'
export const kinds = ['material', 'live_ref', 'anchor', 'artifact'] as const
const flavour = (kind: CardType) => 'aibo:' + kind

// Scope the internal Yjs key by flavour. Externally only the protocol ID is used.
// This also avoids inherited keys on the engine's object-backed block index.
export const key = (card: BoardCard) => flavour(card.cardType) + '/' + card.id
type CardProps = GfxCompatibleProps & {
  cardId: string
  content: string
  revision: number
  personal: boolean
  width: number
  height: number
}
export abstract class CardModel extends GfxBlockElementModel<CardProps> {
  abstract readonly kind: CardType
  get glass() {
    return isGlass(this.card)
  }
  get card(): BoardCard {
    const { cardId, content, revision, width, height } = this.props
    return {
      id: cardId,
      projectId: this.store.id,
      cardType: this.kind,
      payload: JSON.parse(content),
      ...(this.props.personal && { personal: true as const }),
      x: this.x,
      y: this.y,
      ...(width && { width }),
      ...(height && { height }),
      ...(revision >= 0 && { revision })
    }
  }
}
class Material extends CardModel {
  readonly kind = 'material'
}
class LiveReference extends CardModel {
  readonly kind = 'live_ref'
}
class Anchor extends CardModel {
  readonly kind = 'anchor'
}
class Artifact extends CardModel {
  readonly kind = 'artifact'
}
const models = { material: Material, live_ref: LiveReference, anchor: Anchor, artifact: Artifact }

const boardSchema = defineBlockSchema({
  flavour: root,
  metadata: { role: 'root', version: 1, children: kinds.map(flavour) }
})
export const extensions = [
  SurfaceSelectionExtension,
  BlockSchemaExtension(boardSchema),
  ...kinds.map((kind) =>
    BlockSchemaExtension(
      defineBlockSchema({
        flavour: flavour(kind),
        metadata: { role: 'content', version: 1, parent: [root], children: [] },
        props: (): CardProps => ({
          cardId: '',
          content: '{}',
          width: 0,
          height: 0,
          revision: -1,
          personal: false,
          index: 'a0',
          xywh: '[0,0,280,132]'
        }),
        toModel: () => new models[kind]()
      })
    )
  )
]

// Keep arbitrary server payloads opaque to Yjs. Only geometry enters the graphics index.
export function geometry(card: BoardCard) {
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
  return serializeXYWH(
    clamp(card.x, -1e6, 1e6),
    clamp(card.y, -1e6, 1e6),
    clamp(card.width ?? 280, 210, 4096),
    clamp(card.height ?? 132, 96, 4096)
  )
}

export function children(store: Store) {
  return store.root?.children.filter((model): model is CardModel => model instanceof CardModel) ?? []
}

/** What the board tells of as its cards. */
export const realCards = (store: Store) => children(store).filter((model) => !model.glass)

export function reconcile(store: Store, cards: BoardCard[]) {
  const keep = new Set(cards.map(key))
  for (const model of children(store)) if (!keep.has(model.id)) store.deleteBlock(model)
  cards.forEach((card, i) => {
    const id = key(card)
    const props: CardProps = {
      cardId: card.id,
      content: JSON.stringify(card.payload),
      revision: card.revision ?? -1,
      personal: !!card.personal,
      width: card.width ?? 0,
      height: card.height ?? 0,
      index: 'a0' + String(i).padStart(8, '0') + '1',
      xywh: geometry(card)
    }
    const model = store.getModelById<CardModel>(id)
    if (!model) store.addBlock(flavour(card.cardType), { id, ...props }, store.root, i)
    else {
      const changes = Object.entries(props).filter(
        ([name, value]) => model.props[name as keyof CardProps] !== value
      )
      if (changes.length) store.updateBlock(model, Object.fromEntries(changes))
    }
  })
  const ordered = cards.map((card) => store.getModelById<CardModel>(key(card))!)
  if (store.root && ordered.some((child, i) => store.root!.children[i] !== child))
    store.updateBlock(store.root, { children: ordered })
  store.resetHistory()
}
