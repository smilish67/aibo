import { BoardCard, Color, Id, type AiboToCanvasEvent } from '@aibo/protocol'

export const labels = {
  material: '자료',
  live_ref: '라이브 참조',
  anchor: '세션 앵커',
  artifact: '산출물'
}
const statuses = new Map(
  Object.entries({
    active: '진행 중',
    waiting_approval: '승인 대기',
    waiting_2fa: '2단계 인증 대기',
    completed: '완료',
    archived: '보관됨',
    backlog: '백로그',
    unstarted: '시작 전',
    started: '진행 중',
    cancelled: '취소됨',
    open: '열림',
    closed: '닫힘'
  })
)
const references = new Map(
  Object.entries({ issue: '이슈', thread: '스레드', drive: '드라이브', window: '창' })
)

export function field(card: BoardCard, key: string) {
  const value = card.payload[key]
  return typeof value === 'string' ? value.trim() : ''
}

/** Something that runs or changes elsewhere in the app, shown on the board as it is now. */
export type WindowKind = 'session' | 'page' | 'file'
export const windowKind = (card: BoardCard) =>
  card.cardType === 'live_ref' && card.payload.refType === 'window'
    ? (field(card, 'window') as WindowKind)
    : undefined

/** Something a card refers to that opens elsewhere in the app. */
export type CardLink = { kind: 'page'; url: string } | { kind: 'say'; text: string }
export type Source = { url: string; title: string; image?: string }
/** The pages a document is based on. Saved by Core with its card. */
export function sources(card: BoardCard): Source[] {
  const all = card.payload.sources
  return Array.isArray(all)
    ? all.filter(
        (s) => s && typeof s.url === 'string' && typeof s.title === 'string' && URL.canParse(s.url)
      )
    : []
}

export type Look = {
  kind: 'note' | 'search' | 'page' | 'read' | 'edit' | 'run' | 'app'
  label: string
  url?: string
  failed?: boolean
}
export type Branch = {
  id: string
  parent?: string
  title: string
  state: 'waiting' | 'looking' | 'found' | 'stopped' | 'failed'
  way: Look[]
  found?: string
  sources: Source[]
  kept?: boolean
  why?: string
}
export type ResearchMap = {
  state: 'looking' | 'weighing' | 'done' | 'stopped'
  branches: Branch[]
}
/** How Aibo looked into something: one branch for each direction it took. */
export function research(card: BoardCard): ResearchMap | undefined {
  const map = card.payload.map as ResearchMap | undefined
  return map && Array.isArray(map.branches) && map.branches.length ? map : undefined
}

/** The first sentences of a document, without its markup, for a glance on the board. */
export function gist(markdown: string, title: string) {
  let fenced = false
  const lines = markdown
    .slice(0, 6000)
    .split('\n')
    .flatMap((raw) => {
      if (/^\s*(```|~~~)/.test(raw)) fenced = !fenced
      const line = raw.trim()
      if (fenced || /^(```|~~~|\||[-*_=]{3,}$|!\[)/.test(line)) return []
      const text = line
        .replace(/^(?:#{1,6}|>+|[-*+]|\d+[.)])\s+/, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
        .replace(/(?<![\w*])([*_])(\S(?:.*?\S)?)\1(?![\w*])/g, '$2')
        .replace(/`([^`]*)`/g, '$1')
        .trim()
      return !text || text === title.trim() || line.startsWith('#') ? [] : [text]
    })
  return lines.join('\n').slice(0, 360)
}

export function details(card: BoardCard) {
  const status = field(card, 'status')
  const title = field(card, 'title') || field(card, 'refId') || labels[card.cardType]
  const written = card.payload.artifactType === 'document' && field(card, 'text')
  const summary =
    (written && gist(written, title)) ||
    field(card, 'summary') ||
    field(card, 'text') ||
    field(card, 'url')
  const anchorId =
    card.cardType === 'anchor' ? (Id.safeParse(field(card, 'anchorId')).data ?? card.id) : null
  return {
    title,
    summary,
    anchorId,
    status: statuses.get(status) ?? status,
    color: Color.safeParse(field(card, 'colorAccent')).data,
    ref: references.get(field(card, 'refType')) ?? labels.live_ref
  }
}

export function projectCards(projectId: string, cards: BoardCard[]) {
  const valid = new Map<string, BoardCard>()
  for (const input of cards) {
    const result = BoardCard.safeParse(input)
    if (result.success && result.data.projectId === projectId) valid.set(result.data.id, result.data)
  }
  return [...valid.values()]
}

export function inserted(
  event: Extract<AiboToCanvasEvent, { type: 'aibo:insert_card' }>,
  cards: BoardCard[]
): BoardCard {
  const { projectId, cardType, payload } = event
  const id = Id.safeParse(payload.blockId ?? payload.id).data ?? crypto.randomUUID()
  const existing = cards.find((card) => card.id === id && card.cardType === cardType)
  const candidate = BoardCard.safeParse({
    ...existing,
    ...payload,
    projectId,
    cardType,
    id,
    payload: payload.payload ?? { ...existing?.payload, ...payload },
    x: payload.x ?? existing?.x ?? 32,
    y:
      payload.y ??
      existing?.y ??
      cards.reduce((bottom, card) => Math.max(bottom, card.y + (card.height ?? 176) + 24), 32)
  })
  if (candidate.success) return candidate.data
  return { id, projectId, cardType, payload, x: 32, y: 32 + cards.length * 200 }
}
