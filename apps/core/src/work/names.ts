import { sql, type Query } from '../../db/connect.ts'
import type { Actor } from '../contract.ts'
import { list } from './common.ts'

// Whoever reads a message can go to what it speaks of. An issue has a number of its own. A document
// is meant where Aibo puts its exact title in quotation marks or in bold.

export type Name = { text: string; kind: 'issue' | 'document'; id: string; projectId: string }
type Row = { id: string; channelId: string; authorType: string; contentMd: string }

const keys = /\b[a-z][a-z0-9]{0,9}-[1-9]\d{0,8}\b/giu
// Quotation marks of all four languages, among them the corner ones. Every mark may open a title, so
// an apostrophe on the way hides none.
const quoted =
  /(?=(?:["'\u201c\u2018\u300c\u300e\u00ab]([^\n]{1,200}?)["'\u201d\u2019\u300d\u300f\u00bb]|\*\*([^\n]{1,200}?)\*\*))/gu
/** More of them in one look at a room is no conversation any more. */
const most = 200

/** The same messages of one room, with the issues and documents they speak of. Everybody in there
 * can open those. */
export async function withNames<T extends Row>(
  db: Query,
  a: Actor,
  rows: T[]
): Promise<(T & { names?: Name[] })[]> {
  const said = rows.map(({ authorType, contentMd }) => ({
    issues: [...new Set(contentMd.match(keys))],
    titles:
      authorType === 'aibo'
        ? [...new Set([...contentMd.matchAll(quoted)].map((found) => (found[1] ?? found[2]).trim()))]
        : []
  }))
  const issues = [...new Set(said.flatMap((one) => one.issues.map((key) => key.toUpperCase())))]
  const titles = [...new Set(said.flatMap((one) => one.titles))].filter(Boolean)
  const known = new Map<string, Name>()
  if (issues.length)
    for (const row of await db.rows<{ id: string; key: string; projectId: string }>(sql`
      SELECT i.id,i.issue_key AS "key",i.project_id AS "projectId" FROM active_issues i
      JOIN projects p ON p.id=i.project_id AND p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL
      WHERE i.issue_key IN (${list(issues.slice(0, most))})`))
      known.set('issue ' + row.key, { ...row, text: row.key, kind: 'issue' })
  // Of several with the same title it is the one in the project of the room.
  if (titles.length)
    for (const row of await db.rows<{ id: string; title: string; projectId: string }>(sql`
      SELECT d.card_id AS id,d.title,b.project_id AS "projectId" FROM project_documents d
      JOIN board_cards b ON b.id=d.card_id
      JOIN projects p ON p.id=b.project_id AND p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL
      WHERE b.personal=0 AND b.removed_at IS NULL AND d.archived_at IS NULL
      AND d.title IN (${list(titles.slice(0, most))})
      ORDER BY CASE WHEN b.project_id=(SELECT project_id FROM channels WHERE id=${rows[0].channelId})
        THEN 0 ELSE 1 END,d.updated_at DESC,d.card_id`))
      if (!known.has('document ' + row.title))
        known.set('document ' + row.title, {
          text: row.title,
          kind: 'document',
          id: row.id,
          projectId: row.projectId
        })
  if (!known.size) return rows
  return rows.map((row, i) => {
    const names = [
      ...said[i].issues.map((text) => {
        const issue = known.get('issue ' + text.toUpperCase())
        return issue && { text, kind: issue.kind, id: issue.id, projectId: issue.projectId }
      }),
      ...said[i].titles.map((title) => known.get('document ' + title))
    ].filter((name) => !!name)
    return names.length ? { ...row, names } : row
  })
}
