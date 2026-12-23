import type { Issue } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'

// Promotion can copy conversation text into i.title. The original message
// remains a source even after deletion or loss of access to its channel.
const assistantTitle = sql`CASE WHEN i.id IN (
  SELECT linked_issue_id FROM messages WHERE linked_issue_id IS NOT NULL
) THEN NULL ELSE i.title END`

export function issueTitle(tx: Query, p: string, id: string) {
  return tx.one<{ title: string | null }>(
    sql`SELECT ${assistantTitle} AS title FROM issues i WHERE i.id=${id} AND i.project_id=${p}`
  )
}

// A native Issue (including a fresh promotion) is safe to link by key alone.
// Only include a title explicitly selected for assistant use.
export const issueLink = (row: Pick<Issue, 'id' | 'issueKey'>, title?: string | null) => ({
  kind: 'issue' as const,
  id: row.id,
  label: title ? row.issueKey + ' · ' + title.slice(0, 200) : row.issueKey
})
