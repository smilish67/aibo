import type { Issue } from '@aibo/protocol'

export const issueLink = (row: Pick<Issue, 'id' | 'issueKey'>, title?: string | null) => ({
  kind: 'issue' as const,
  id: row.id,
  label: title ? row.issueKey + ' · ' + title.slice(0, 200) : row.issueKey
})
