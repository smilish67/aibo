import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Color, Label, type AssistantLink, type Channel } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { retitleDocument, sharedDocument } from '../desk/documents.ts'
import { membership } from '../security/identity.ts'
import { announce, getChannel } from '../work/common.ts'
import { listAssistantChannels } from '../work/channel-service.ts'
import { catalogChanged, restoreTrash, trashCatalog } from '../work/plane-trash.ts'
import type { Observation } from './brain-tools.ts'
import { scrub } from './model.ts'
import { backwards, type Change } from './undo.ts'

// What stands around the issues and documents of a project: its name, its cycles, modules and
// labels, and what things are called.
const kinds = { cycle: 'cycles', module: 'modules', label: 'labels' } as const
export const projectTools = {
  change_groups: {
    description:
      'Make, change or remove cycles, modules and labels of this project. Issues are put into them with change_issues. The user can take it back, so do not ask first.',
    args: z.strictObject({
      groups: z
        .array(
          z.strictObject({
            kind: z.enum(['cycle', 'module', 'label']),
            name: Label.describe('The one that is there, or the name of a new one'),
            rename: Label.optional(),
            start: z.iso.date().nullable().optional().describe('Cycles only'),
            end: z.iso.date().nullable().optional().describe('Cycles only'),
            description: z.string().max(10000).optional().describe('Modules only'),
            color: Color.optional().describe('Labels only'),
            remove: z.literal(true).optional()
          })
        )
        .min(1)
        .max(20)
    })
  },
  rename: {
    description: 'Give a document, a channel or this project another name.',
    args: z.strictObject({
      kind: z.enum(['document', 'channel', 'project']),
      name: Label.optional().describe('What it is called now. Not for the project'),
      to: Label
    })
  }
} as const
export type ProjectCall = {
  [K in keyof typeof projectTools]: { name: K; args: z.output<(typeof projectTools)[K]['args']> }
}[keyof typeof projectTools]

export const same = (a: string, b: string) =>
  a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()
export class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why)
}
type Row = Record<'id' | 'name', string> & Record<string, string | null>
export type Group = z.output<(typeof projectTools)['change_groups']['args']>['groups'][number]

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

export async function useProject(
  ctx: Context,
  a: Actor,
  p: string,
  call: ProjectCall,
  undoable: (change: Change) => void
): Promise<{ observation: Observation; links?: AssistantLink[] }> {
  const { db } = ctx
  try {
    await membership(db, a, a.workspaceId, true, p)
    return call.name === 'rename'
      ? await rename(call.args)
      : { observation: await change(call.args.groups) }
  } catch (error) {
    if (error instanceof Refused) return { observation: { status: 'refused', message: error.message } }
    const code = (error as { code?: string }).code
    if (!code) throw error
    return { observation: { status: 'refused', message: 'Not possible (' + code + ').' } }
  }

  async function change(groups: Extract<ProjectCall, { name: 'change_groups' }>['args']['groups']) {
    await ctx.security.guard(a, {
      tier: 1,
      action: 'issue.edit',
      projectId: p,
      label: tr('Change cycles, modules and labels')
    })
    const backs: (() => Promise<unknown>)[] = []
    const done: { kind: string; name: string; did?: string; refused?: string }[] = []
    for (const wish of groups) {
      const entry = { kind: wish.kind, name: wish.rename ?? wish.name }
      try {
        const { did, back } = await changeGroup(ctx, a, p, wish)
        if (back) backs.push(back)
        done.push({ ...entry, did: did === 'same' ? 'nothing, it is like that' : did })
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        done.push({ ...entry, refused: error.message })
      }
    }
    await catalogChanged(ctx, a, p)
    if (backs.length)
      undoable({
        what: tr('Project'),
        ids: [p],
        verb: tr('changed§issue'),
        async back() {
          await backwards(backs).finally(() => catalogChanged(ctx, a, p))
        }
      })
    return {
      status: done.every((d) => d.refused) ? ('refused' as const) : ('result' as const),
      data: done
    }
  }

  async function rename({ kind, name = '', to }: Extract<ProjectCall, { name: 'rename' }>['args']) {
    if (scrub(to) !== to) refuse('This looks like it holds a secret. Not saved.')
    const renamed = (link: AssistantLink) => ({
      observation: { status: 'result' as const, message: 'Renamed.' },
      links: [link]
    })
    if (kind === 'document') {
      const row = await sharedDocument(db, a, p, { title: name }, true)
      if (!row) return refuse('There is no one document with this title here.')
      await retitleDocument(ctx, a, p, row.id, to)
      undoable({
        what: tr('Document'),
        ids: [row.id],
        verb: tr('renamed'),
        back: () => retitleDocument(ctx, a, p, row.id, row.title, to)
      })
      return renamed({ kind: 'document', projectId: p, id: row.id, label: to })
    }
    if (kind === 'channel') {
      const rooms = [...(await listAssistantChannels(db, a, p)), ...(await listAssistantChannels(db, a))]
      const found = rooms.filter((room) => same(room.name, name.replace(/^#/, '')))
      if (found.length !== 1) refuse('Channels here: ' + rooms.map((room) => room.name).join(', '))
      return renamed(await renameRoom(ctx, a, found[0], to, undoable))
    }
    return renamed(await renameProject(ctx, a, p, to, undoable))
  }
}
