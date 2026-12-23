import { z } from 'zod'
import { AssistantSubject, Id } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { visibleCard } from '../desk/board.ts'
import { verifyDiscussion } from './subject.ts'
import type { Category } from './read-access.ts'

// A short handoff is useful on reload. The model never receives this cache.
// References are checked again as the current viewer, without fetching any
// message body, document content or attachment just to render a conversation.
export const scopeProof = z.strictObject({
  cards: z.array(Id).max(256),
  issues: z.array(Id).max(20),
  discussions: z.array(AssistantSubject).max(20),
  categories: z.array(z.enum(['channel', 'file', 'calendar'])).max(3),
  recipient: z.hash('sha256').optional()
})
export type ScopeProof = z.output<typeof scopeProof>
export type Settings = (
  a: Actor
) => Promise<{ key: string; controls: Record<Category, 'allow' | 'ask' | 'deny'> }>

export function visibility(ctx: Context, actor: Actor, project: string, settings?: Settings) {
  let access: ReturnType<Settings> | undefined
  const checked = new Map<string, Promise<boolean>>()
  async function check(proof: ScopeProof) {
    if (proof.categories.length) {
      if (!settings || !proof.recipient) return false
      const current = await (access ??= settings(actor))
      if (
        proof.recipient !== current.key ||
        proof.categories.some((k) => current.controls[k] === 'deny')
      )
        return false
    }
    for (const ref of proof.discussions) {
      if (!('joinedAt' in ref)) return false
      await verifyDiscussion(ctx, actor, project, ref)
    }
    if (proof.cards.length) {
      const rows = await ctx.db
        .rows(sql`SELECT b.id FROM board_cards b LEFT JOIN project_documents d ON d.card_id=b.id
        WHERE b.project_id=${project} AND b.removed_at IS NULL AND d.archived_at IS NULL
          AND ${visibleCard(actor)} AND b.id IN (${sql.join(
            proof.cards.map((id) => sql`${id}`),
            sql`,`
          )})`)
      if (rows.length !== proof.cards.length) return false
    }
    if (proof.issues.length) {
      const rows = await ctx.db
        .rows(sql`SELECT i.id FROM active_issues i LEFT JOIN issue_details d ON d.issue_id=i.id
        WHERE i.project_id=${project} AND d.archived_at IS NULL
          AND i.id IN (${sql.join(
            proof.issues.map((id) => sql`${id}`),
            sql`,`
          )})`)
      if (rows.length !== proof.issues.length) return false
    }
    return true
  }
  return (proof: ScopeProof) => {
    const key = JSON.stringify(proof)
    if (!checked.has(key))
      checked.set(
        key,
        check(proof).catch(() => false)
      )
    return checked.get(key)!
  }
}
