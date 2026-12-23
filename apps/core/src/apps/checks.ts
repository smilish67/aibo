import { createHash } from 'node:crypto'
import { z } from 'zod'
import { word } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { cron } from './clock.ts'
import { costWatchdog } from './worker.ts'
import type { Builtin } from './registry.ts'

export type Metric = 'spend' | 'progress' | 'deadline'

/** Construct only a data description. No entrypoint is evaluated and no
 * source code or queries come from the user, chat or model. */
export function checkDefinition(metric: Metric, name: string, schedule: string): Builtin {
  cron(schedule, new Date())
  if (metric === 'spend') {
    // Keep the two existing MCP names and the workspace's single billing KV.
    return { ...costWatchdog, manifest: { ...costWatchdog.manifest, name, schedule } }
  }
  const digest = createHash('sha256')
    .update(JSON.stringify([name, schedule]))
    .digest('hex')
    .slice(0, 12)
  const id = metric + '-' + digest
  const key = metric + '_ratio'
  const action = 'check_' + metric + '_' + digest
  const label =
    metric === 'progress'
      ? word('Issues done')
      : word("Open issues with a due date that aren't late yet")
  return {
    manifest: {
      id,
      name,
      schedule,
      version: '1.0.0',
      entrypoint: './checks.ts',
      mcpTools: [{ name: action, description: 'Update: ' + label }],
      mobileSheet: {
        widgets: [
          { type: 'progress', key, label },
          { type: 'action', tool: action, label: word('Check now') }
        ]
      }
    },
    scheduledTool: action,
    settings: z.strictObject({}),
    initial: { [key]: null },
    widgets: (state) => ({ [key]: state[key] ?? null }),
    async measure(tx, projectId, date) {
      const condition =
        metric === 'deadline'
          ? sql`AND i.due_date IS NOT NULL AND s.state_group<>'completed'`
          : sql.empty()
      const good = metric === 'progress' ? sql`s.state_group='completed'` : sql`i.due_date>=${date}`
      return (await tx.one(sql`SELECT CAST(count(*) AS INTEGER) AS total,
        CAST(coalesce(sum(CASE WHEN ${good} THEN 1 ELSE 0 END),0) AS INTEGER) AS done
        FROM active_issues i JOIN issue_states s ON s.id=i.state_id
        LEFT JOIN issue_details d ON d.issue_id=i.id
        WHERE i.project_id=${projectId} AND s.state_group<>'cancelled' AND d.archived_at IS NULL ${condition}`))!
    },
    tools: {
      [action]: {
        tier: 1,
        run: ({ done, total }) => {
          const value = total ? Number(done) / Number(total) : null
          return {
            data: { status: value === null ? 'no_data' : 'ok', done, total, [key]: value },
            updates: { [key]: value }
          }
        }
      }
    }
  }
}

// Rebuild the policy from a recognized kind. Registry separately requires
// equality of every field. No writable plugin path, deserialization or eval.
export function resolveCheck(input: { id: string; name?: unknown; schedule?: unknown }) {
  if (typeof input.name !== 'string' || typeof input.schedule !== 'string') return
  const metric =
    input.id === costWatchdog.manifest.id
      ? 'spend'
      : input.id.startsWith('progress-')
        ? 'progress'
        : input.id.startsWith('deadline-')
          ? 'deadline'
          : null
  if (
    !metric ||
    !/^(?:(?:\*|\*\/(?:[2-6]|10|12|15|20|30)) \* \* \* \*|0 (?:\*|\*\/(?:[23468]|12)) \* \* \*|[1-5]?\d (?:1?\d|2[0-3]) \* \* (?:\*|1-5|[0-6]))$/.test(
      input.schedule
    )
  )
    return
  try {
    return checkDefinition(metric, input.name, input.schedule)
  } catch {
    return
  }
}
