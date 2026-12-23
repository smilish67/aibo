import type { AssistantLink, BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'

export type Target = { tabId: string; blockId?: string; channelId?: string }
export type Answer = {
  text: string
  anchorId?: string
  target?: Target
  links?: AssistantLink[]
  reveal?: boolean
}
export function summary(card: BoardCard) {
  const { title, text, summary, status, url } = card.payload
  return (
    [title, status, summary || text, url]
      .filter((v): v is string => typeof v === 'string' && !!v.trim())
      .map((v) => v.trim().slice(0, 900))
      .join(' · ') || tr('Untitled material')
  )
}
export function quoted(cards: BoardCard[]): Answer {
  const target = cards[0]
  if (!target)
    return {
      text: tr('There is no material to look at in this project.')
    }
  const grounding = cards.slice(0, 12).map((v, i) => i + 1 + '. ' + summary(v).slice(0, 400))
  const lines = [
    cards.length === 1
      ? tr('Found this card.')
      : tr('This is what {count} cards say.', { count: cards.length }),
    ...grounding
  ]
  if (cards.length > 12)
    lines.push(tr('The other {note} are on the board.', { note: cards.length - 12 }))
  return {
    text: lines.join('\n'),
    links: cards.slice(0, 12).map((c) => ({
      kind: 'board',
      id: c.id,
      projectId: c.projectId,
      label: String(c.payload.title || tr('Material')).slice(0, 240)
    })),
    target: { tabId: 'board', blockId: target.id }
  }
}
