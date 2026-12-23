import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { stateName as called } from './catalog.ts'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, type Context } from '../contract.ts'
import { actor, channel, getChannel, list, params, visible } from './common.ts'
import { checkViewer } from './buzz.ts'

type Link = {
  messageId: string
  issueId: string
  issueKey: string
  projectId: string
  projectName: string
  stateName: string
  stateColor: string
  trashed: number
}

// Look up by visible message, never by an arbitrary list of issue IDs. A
// workspace-level room may point at any active project in this workspace.
// A project room may point only at its own project. The FK alone is weaker.
export async function issueLinks(db: Query, a: Actor, room: string, ids: string[]) {
  if (!ids.length) return []
  const rows = await db.rows<Link>(sql`
    SELECT m.id AS "messageId", i.id AS "issueId", i.issue_key AS "issueKey",
      i.project_id AS "projectId", p.name AS "projectName", s.name AS "stateName",
      s.color AS "stateColor", CASE WHEN i.trash_id IS NULL THEN 0 ELSE 1 END AS trashed
    FROM messages m JOIN channels c ON c.id=m.channel_id
    JOIN issues i ON i.id=m.linked_issue_id AND (c.project_id IS NULL OR i.project_id=c.project_id)
    JOIN projects p ON p.id=i.project_id AND p.workspace_id=c.workspace_id AND p.archived_at IS NULL
    JOIN issue_states s ON s.id=i.state_id AND s.project_id=i.project_id
    WHERE ${visible(a)} AND c.id=${room} AND m.deleted_at IS NULL
      AND m.linked_issue_id IS NOT NULL AND m.id IN (${list(ids)})`)
  return rows.map(
    ({ messageId, issueId, issueKey, projectId, projectName, stateName, stateColor, trashed }) => ({
      messageId,
      linkedIssueId: issueId,
      linkedIssue: trashed
        ? { status: 'trashed' as const, issueKey, projectName }
        : { status: 'active' as const, issueKey, projectId, stateName: called(stateName), stateColor }
    })
  )
}

// A socket invalidation carries no message or issue contents. Refresh only
// mounted links, including a pinned result or a deep-linked reply off page.
export function installIssueLinks(ctx: Context) {
  ctx.app.get(channel + '/issue-links', async (req) => {
    const a = await actor(ctx, req)
    const room = await getChannel(ctx.db, a, params(req).channelId)
    await checkViewer(ctx.db, req, a, room)
    const { ids } = z
      .strictObject({
        ids: z
          .string()
          .transform((s) => s.split(','))
          .pipe(z.array(Id).min(1).max(100))
      })
      .parse(req.query)
    return issueLinks(ctx.db, a, room.id, ids)
  })
}
