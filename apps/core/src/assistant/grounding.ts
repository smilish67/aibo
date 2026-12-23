import type { AssistantLink, BoardCard } from '@aibo/protocol'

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
      .join(' · ') || '제목 없는 자료'
  )
}
export function quoted(cards: BoardCard[]): Answer {
  const target = cards[0]
  if (!target)
    return {
      text: '이 프로젝트에서 확인할 자료가 없어요.'
    }
  const grounding = cards.slice(0, 12).map((v, i) => i + 1 + '. ' + summary(v).slice(0, 400))
  const lines = [
    cards.length === 1 ? '이 카드를 찾았어요.' : cards.length + '개 카드에서 확인한 내용이에요.',
    ...grounding
  ]
  if (cards.length > 12) lines.push('나머지 ' + (cards.length - 12) + '건은 보드에서 볼 수 있어요.')
  return {
    text: lines.join('\n'),
    links: cards.slice(0, 12).map((c) => ({
      kind: 'board',
      id: c.id,
      projectId: c.projectId,
      label: String(c.payload.title || '자료').slice(0, 240)
    })),
    target: { tabId: 'board', blockId: target.id }
  }
}
