import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { memoryOf } from './vault.ts'

// Earlier versions counted how often the same was asked for, and kept the rules a person had
// confirmed in the database. Those rules belong to the one memory there is now.

export async function moveIn(ctx: Context, a: Actor) {
  const memory = memoryOf(ctx, a)
  if (memory.moved()) return
  const mine = sql`workspace_id=${a.workspaceId} AND user_id=${a.user.id}`
  const rows = await ctx.db.rows<{ body: string; ids: string }>(
    sql`SELECT proposed_rule_md AS body,evidence_transcript_ids_json AS ids FROM arcadia_morning_questions
      WHERE ${mine} AND status='accepted' ORDER BY shown_date`
  )
  // A rule held for the project it was asked for in.
  const rules = await Promise.all(
    rows.map(async ({ body, ids }) => ({
      body,
      project: await ctx.db.one<{ id: string; name: string }>(
        sql`SELECT p.id,p.name FROM arcadia_notes n JOIN projects p ON p.id=n.project_id
          WHERE n.workspace_id=${a.workspaceId} AND n.user_id=${a.user.id}
          AND n.source_transcript_id=${JSON.parse(ids)[0] ?? ''} LIMIT 1`
      )
    }))
  )
  await memory.moveIn(rules)
}
