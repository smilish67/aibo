import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { states } from '../work/catalog.ts'
import { listAssistantChannels } from '../work/channel-service.ts'
import { scrub } from '../secrets.ts'

type Row = Record<'id' | 'name', string> & Record<string, string | null>

/** How a project is set up: what stands around its issues and documents. */
export async function projectFacts(ctx: Context, a: Actor, p: string) {
  const { db } = ctx
  const project = await db.one<{ name: string; description: string; prefix: string }>(
    sql`SELECT name,description,key_prefix AS prefix FROM projects WHERE id=${p} AND workspace_id=${a.workspaceId}`
  )
  const steps = await db.transaction((tx) => states(tx, p))
  const count = (table: 'cycles' | 'modules', column: 'cycle_id' | 'module_id', more: string[]) =>
    db.rows<Row & { all: number; done: number }>(sql`SELECT g.name,
      ${sql.join(
        more.map((name) => sql`g.${sql.identifier(name)}`),
        sql`,`
      )},
      CAST(count(i.id) AS INTEGER) AS "all",
      CAST(coalesce(sum(CASE WHEN s.state_group='completed' THEN 1 ELSE 0 END),0) AS INTEGER) AS "done"
      FROM ${sql.identifier(table)} g LEFT JOIN active_issues i ON i.${sql.identifier(column)}=g.id
      LEFT JOIN issue_states s ON s.id=i.state_id WHERE g.project_id=${p}
      GROUP BY g.id,g.name,${sql.join(
        more.map((name) => sql`g.${sql.identifier(name)}`),
        sql`,`
      )} ORDER BY g.name`)
  const [cycles, modules, labels, members, channels] = await Promise.all([
    count('cycles', 'cycle_id', ['start_date', 'end_date']),
    count('modules', 'module_id', ['description']),
    db.rows<Row>(sql`SELECT name,color FROM labels WHERE project_id=${p} ORDER BY name`),
    db.rows<Row>(sql`SELECT u.id,u.name FROM users u JOIN workspace_members w ON w.user_id=u.id
      WHERE w.workspace_id=${a.workspaceId} ORDER BY u.name,u.id`),
    listAssistantChannels(db, a, p)
  ])
  return {
    name: project?.name,
    description: project?.description ? scrub(project.description).slice(0, 2000) : undefined,
    issue_keys: project?.prefix + '-…',
    states: steps.map((s) => s.name),
    labels: labels.map((l) => l.name),
    cycles: cycles.map((c) => ({
      name: c.name,
      start: c.start_date ?? undefined,
      end: c.end_date ?? undefined,
      issues: c.all,
      done: c.done
    })),
    modules: modules.map((m) => ({
      name: m.name,
      description: m.description ? scrub(m.description).slice(0, 400) : undefined,
      issues: m.all,
      done: m.done
    })),
    members: members.map((m) => (m.id === a.user.id ? m.name + ' (the user)' : m.name)),
    channels: channels.map((c) => c.name)
  }
}
