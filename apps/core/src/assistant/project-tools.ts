import { randomUUID } from 'node:crypto'
import type { AssistantLink, Channel } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { announce, getChannel } from '../work/common.ts'
import { catalogChanged, restoreTrash, trashCatalog } from '../work/plane-trash.ts'
import { scrub } from '../secrets.ts'
import type { Change } from './undo.ts'

// What stands around the issues and documents of a project: its name, its channels, its cycles,
// modules and labels.
const kinds = { cycle: 'cycles', module: 'modules', label: 'labels' } as const

export const same = (a: string, b: string) =>
  a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()
/** Whether a project has a label, a cycle or a module of this name. */
export async function listed(db: Query, p: string) {
  const rows = await db.rows<{ name: string }>(sql`SELECT name FROM labels WHERE project_id=${p}
    UNION SELECT name FROM cycles WHERE project_id=${p}
    UNION SELECT name FROM modules WHERE project_id=${p}`)
  return (name: string) => rows.some((row) => same(row.name, name))
}
export class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why)
}
type Row = Record<'id' | 'name', string> & Record<string, string | null>
export type Group = {
  kind: keyof typeof kinds
  name: string
  rename?: string
  start?: string | null
  end?: string | null
  description?: string
  color?: string
  remove?: true
}

/** Makes, changes or removes one cycle, module or label, and says how that is taken back. */
export async function changeGroup(ctx: Context, a: Actor, p: string, wish: Group) {
  const { db } = ctx
  const table = sql.identifier(kinds[wish.kind])
  const name = wish.rename ?? wish.name
  if (scrub(name) !== name) refuse('This looks like it holds a secret. Not saved.')
  const rows = await db.rows<Row>(sql`SELECT * FROM ${table} WHERE project_id=${p} ORDER BY name,id`)
  const row = rows.find((r) => same(r.name, wish.name))
  if (wish.remove) {
    if (!row) refuse('There are: ' + (rows.map((r) => r.name).join(', ') || 'none'))
    const { trashId } = await trashCatalog(ctx, a, p, kinds[wish.kind], row!.id)
    return { did: 'removed' as const, back: () => restoreTrash(ctx, a, p, trashId) }
  }
  if (wish.kind === 'label' && rows.some((r) => r.id !== row?.id && same(r.name, name)))
    refuse('There is a label with this name already.')
  const values: Record<string, string | null> =
    wish.kind === 'cycle'
      ? {
          name,
          start_date: wish.start === undefined ? (row?.start_date ?? null) : wish.start,
          end_date: wish.end === undefined ? (row?.end_date ?? null) : wish.end,
          status: row?.status ?? 'planned'
        }
      : wish.kind === 'module'
        ? { name, description: wish.description ?? row?.description ?? '' }
        : { name, color: wish.color ?? row?.color ?? '#888cff' }
  if (values.start_date && values.end_date && values.start_date > values.end_date)
    refuse('It would end before it starts.')
  const columns = Object.entries(values)
  const put = (id: string, values: [string, string | null][]) =>
    db.rows(
      sql`UPDATE ${table} SET ${sql.join(
        values.map(([name, value]) => sql`${sql.identifier(name)}=${value}`),
        sql`,`
      )} WHERE id=${id} AND project_id=${p}`
    )
  if (row) {
    const changed = columns.filter(([name, value]) => (row[name] ?? null) !== value)
    if (!changed.length) return { did: 'same' as const }
    await put(row.id, changed)
    const { id } = row
    const back = async () => {
      const now = await db.one<Row>(sql`SELECT * FROM ${table} WHERE id=${id} AND project_id=${p}`)
      const own = changed.filter(([name, value]) => now && (now[name] ?? null) === value)
      if (own.length)
        await put(
          id,
          own.map(([name]) => [name, row[name] ?? null])
        )
      if (own.length < changed.length) fail(409, 'edit_conflict')
    }
    return { did: 'changed' as const, back }
  }
  const id = randomUUID()
  await db.rows(
    sql`INSERT INTO ${table}(id,project_id,${sql.join(
      columns.map(([name]) => sql.identifier(name)),
      sql`,`
    )}) VALUES(${id},${p},${sql.join(
      columns.map(([, value]) => sql`${value}`),
      sql`,`
    )})`
  )
  const back = async () => {
    const used =
      wish.kind === 'label'
        ? sql`SELECT 1 FROM issue_labels WHERE label_id=${id}`
        : sql`SELECT 1 FROM active_issues WHERE ${sql.identifier(wish.kind + '_id')}=${id}`
    const now = await db.one<Row>(sql`SELECT * FROM ${table} WHERE id=${id} AND project_id=${p}`)
    // Somebody changed it or put it to use meanwhile.
    const touched = now && columns.some(([name, value]) => (now[name] ?? null) !== value)
    if (touched || (await db.one(used))) fail(409, 'edit_conflict')
    await trashCatalog(ctx, a, p, kinds[wish.kind], id)
  }
  return { did: 'made' as const, back }
}

export async function renameRoom(
  ctx: Context,
  a: Actor,
  room: Channel,
  to: string,
  undoable: (change: Change) => void
): Promise<AssistantLink> {
  if (room.createdBy !== a.user.id) refuse('Only who made this channel can rename it.')
  const call = async (name: string, from?: string) => {
    await ctx.security.guard(a, {
      tier: 1,
      action: 'channel.edit',
      projectId: room.projectId ?? undefined,
      label: tr('Rename a channel')
    })
    await ctx.db.transaction(async (tx) => {
      const current = await getChannel(tx, a, room.id, true)
      if (current.createdBy !== a.user.id) fail(403, 'not_channel_owner')
      if (from !== undefined && current.name !== from) fail(409, 'edit_conflict')
      await tx.rows(sql`UPDATE channels SET name=${name} WHERE id=${room.id} AND archived_at IS NULL`)
    })
    await announce(ctx, a, { type: 'channel:changed', channelId: room.id })
  }
  await call(to)
  undoable({ what: tr('Channel'), ids: [room.id], verb: tr('renamed'), back: () => call(room.name, to) })
  return { kind: 'channel', id: room.id, label: '#' + to }
}

export async function renameProject(
  ctx: Context,
  a: Actor,
  p: string,
  to: string,
  undoable: (change: Change) => void
): Promise<AssistantLink> {
  const before = await ctx.db.one<{ name: string }>(
    sql`SELECT name FROM projects WHERE id=${p} AND workspace_id=${a.workspaceId}`
  )
  if (!before) return refuse('No project is open.')
  const call = async (name: string, from?: string) => {
    await ctx.security.guard(a, {
      tier: 1,
      action: 'project.edit',
      projectId: p,
      label: tr('Rename the project')
    })
    const done = await ctx.db.one(
      sql`UPDATE projects SET name=${name} WHERE id=${p} AND workspace_id=${a.workspaceId}
        ${from === undefined ? sql.empty() : sql`AND name=${from}`} RETURNING id`
    )
    if (!done) fail(409, 'edit_conflict')
    await catalogChanged(ctx, a, p)
  }
  await call(to)
  undoable({ what: tr('Project'), ids: [p], verb: tr('renamed'), back: () => call(before.name, to) })
  return { kind: 'project', projectId: p, label: to }
}
