import { z } from 'zod'
import { Id, type BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { access, audience, lockProject, projectRoot } from './access.ts'
import { visibleCard, makeRoom } from './board.ts'
import { archiveFromBoard } from './documents.ts'
import { workSessions } from '../desktop/work-sessions.ts'

const path = projectRoot + '/board/trash'
const change = z.strictObject({
  items: z
    .array(z.strictObject({ id: Id, revision: z.int().positive() }))
    .min(1)
    .max(256),
  restore: z.boolean().default(false)
})
type Item = {
  id: string
  card_type: BoardCard['cardType']
  personal: number
  revision: number
  removed_at: string | null
  doc_revision: number | null
  archived_at: string | null
}

// A reference is not the object behind it. Never hydrate private threads or
// Drive in the bin. Archived documents already have a recovery list of their own.
export function installTrash(ctx: Context) {
  ctx.app.get(path, async (req) => {
    const { actor, projectId } = await access(ctx, req)
    const rows = await ctx.db.rows<Item & { payload_json: string }>(
      sql`SELECT b.id,b.card_type,b.revision,b.payload_json,b.removed_at FROM board_cards b
      WHERE b.project_id=${projectId} AND b.removed_at IS NOT NULL AND ${visibleCard(actor)}
      ORDER BY b.removed_at DESC,b.id`
    )
    return rows.map((r) => {
      const data = JSON.parse(r.payload_json)
      const title =
        r.card_type === 'live_ref' && data.refType !== 'window'
          ? data.refType === 'thread'
            ? tr('Link to a thread')
            : data.refType === 'issue'
              ? tr('Link to an issue')
              : tr('Link to Google Drive')
          : typeof data.title === 'string' && data.title.trim()
            ? data.title.slice(0, 255)
            : tr('Untitled')
      return { id: r.id, revision: r.revision, cardType: r.card_type, title, removedAt: r.removed_at }
    })
  })
  ctx.app.post(path, async (req) => {
    const { items, restore } = change.parse(req.body)
    const versions = new Map(items.map((i) => [i.id, i.revision]))
    if (versions.size !== items.length) fail(400, 'duplicate_card')
    const { actor, projectId } = await access(ctx, req, {
      action: 'document.edit',
      label: restore ? tr('Restore on the board') : tr('Delete from the board')
    })
    const rows = await moveCards(ctx, actor, projectId, [...versions.keys()], restore, versions)
    return rows.map(({ id, revision }) => ({ id, revision }))
  })
}

/** Takes cards off the canvas, or brings them back. Without versions, those that are not there are left out. */
export async function moveCards(
  ctx: Context,
  actor: Actor,
  projectId: string,
  ids: string[],
  restore: boolean,
  versions?: Map<string, number>
) {
  const { workspaceId } = actor
  const rows = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, projectId)
    if (
      !(await tx.one(
        sql`SELECT id FROM projects WHERE id=${projectId} AND workspace_id=${workspaceId} AND archived_at IS NULL`
      ))
    )
      fail(404, 'project_not_found')
    const found = await tx.rows<
      Item & { payload_json: string }
    >(sql`SELECT b.id,b.card_type,b.personal,b.revision,b.removed_at,b.payload_json,
      d.revision AS doc_revision,d.archived_at FROM board_cards b LEFT JOIN project_documents d ON d.card_id=b.id
      WHERE b.project_id=${projectId} AND ${visibleCard(actor)}
      AND b.id IN (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`,`
      )})
      ORDER BY b.id ${tx.dialect === 'pg' ? sql`FOR UPDATE OF b` : sql.empty()}`)
    if (versions && found.length !== ids.length) fail(404, 'unknown_card')
    const rows = found.filter((row) => {
      const movable = Boolean(row.removed_at || row.archived_at) === restore
      if (versions && (!movable || row.revision !== versions.get(row.id))) fail(409, 'stale_card')
      return movable
    })
    const now = new Date().toISOString()
    for (const row of rows) {
      if (row.doc_revision !== null) {
        await archiveFromBoard(tx, actor, projectId, row.id, row.doc_revision, !restore)
      } else {
        if (restore) await makeRoom(tx, actor, projectId, row.id)
        const changed = await tx.one(sql`UPDATE board_cards SET removed_at=${restore ? null : now},
          updated_at=${now},revision=revision+1 WHERE project_id=${projectId} AND id=${row.id}
          AND revision=${row.revision} RETURNING id`)
        if (!changed) fail(409, 'stale_card')
      }
    }
    return rows
  })
  for (const row of rows) {
    const anchor = row.card_type === 'anchor'
    await ctx.security.publish(anchor || row.personal ? audience(actor) : { workspaceId }, {
      type: 'board:changed',
      projectId,
      blockId: row.id,
      ...(anchor ? { areaId: actor.areaId ?? 'main' } : {})
    })
  }
  return rows.map(({ id, revision, payload_json }) => {
    const data = JSON.parse(payload_json)
    if (!restore && data.window === 'session') workSessions(ctx)?.left(actor, String(data.refId))
    return { id, revision: revision + 1, title: String(data.title ?? '') }
  })
}
