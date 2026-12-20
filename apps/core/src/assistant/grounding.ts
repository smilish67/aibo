import { sql } from '../../db/connect.ts'
import type { AssistantLink, BoardCard } from '@aibo/protocol'
import type { Context } from '../contract.ts'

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
export async function projectIssues(
  ctx: Context,
  projectId: string,
  prompt: string
): Promise<Answer | undefined> {
  const key = prompt.match(/\b[A-Z][A-Z0-9]{0,9}-[1-9]\d{0,8}\b/i)?.[0].toUpperCase()
  if (!key && !/(이슈|티켓|진행\s*상황|할\s*일|미완료)/u.test(prompt)) return
  const rows = await ctx.db.rows<{
    id: string
    name: string
    title: string
    issue_key: string
    due_date: string | null
  }>(
    sql`SELECT i.id,s.name,i.title,i.issue_key,i.due_date FROM active_issues i JOIN issue_states s ON i.state_id=s.id
     WHERE i.project_id=${projectId} AND ${key ? sql`i.issue_key=${key}` : sql`s.state_group NOT IN ('completed','cancelled')`}
     ORDER BY CASE i.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, i.due_date ASC NULLS LAST, i.sequence_id DESC LIMIT 8`
  )
  if (!rows.length)
    return {
      text: key ? key + ' 이슈를 이 프로젝트에서 찾지 못했어요.' : '이 프로젝트에 남은 이슈가 없어요.'
    }
  return {
    text: rows
      .map(
        (r) =>
          r.issue_key + ' · ' + r.title + ' — ' + r.name + (r.due_date ? ' (' + r.due_date + ')' : '')
      )
      .join('\n'),
    links: rows.map((r) => ({
      kind: 'issue',
      id: r.id,
      label: (r.issue_key + ' · ' + r.title).slice(0, 240)
    })),
    target: { tabId: 'issues', blockId: rows[0].id }
  }
}

export function focus(cards: BoardCard[], prompt: string) {
  const match = cards.find(
    (c) =>
      typeof c.payload.title === 'string' &&
      c.payload.title.length > 1 &&
      prompt.includes(c.payload.title)
  )
  return match ?? cards[0]
}
export function quoted(cards: BoardCard[], prompt: string): Answer {
  const target = focus(cards, prompt)
  if (!target)
    return {
      text: '이 프로젝트의 보드가 비어 있어요. “메모: 회의 준비”처럼 적어 주시면 보드에 남길게요.'
    }
  const grounding = cards.slice(0, 12).map((v, i) => i + 1 + '. ' + summary(v).slice(0, 400))
  const lines = [
    cards.length === 1 ? '이 카드를 찾았어요.' : cards.length + '개 카드에서 확인한 내용이에요.',
    ...grounding
  ]
  if (cards.length > 12) lines.push('나머지 ' + (cards.length - 12) + '건은 보드에서 볼 수 있어요.')
  return {
    text: lines.join('\n'),
    links: cards
      .slice(0, 12)
      .map((c) => ({
        kind: 'board',
        id: c.id,
        projectId: c.projectId,
        label: String(c.payload.title || '자료').slice(0, 240)
      })),
    target: { tabId: 'board', blockId: target.id }
  }
}
