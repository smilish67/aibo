import { randomUUID } from 'node:crypto'
import { rmdir } from 'node:fs/promises'
import { z } from 'zod'
import { Color, Label, type AssistantLink, type Channel } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { sql } from '../../../db/connect.ts'
import { fail } from '../../contract.ts'
import { createArea } from '../../desk/areas.ts'
import { getTabs } from '../../desk/tabs.ts'
import { membership } from '../../security/identity.ts'
import { createProject } from '../../security/workspaces.ts'
import { ensureAssistantChannel, listAssistantChannels } from '../../work/channel-service.ts'
import { announce, getChannel } from '../../work/common.ts'
import { catalogChanged } from '../../work/plane-trash.ts'
import { scrub } from '../../secrets.ts'
import {
  changeGroup,
  listed,
  Refused,
  renameProject,
  renameRoom,
  same,
  type Group
} from '../project-tools.ts'
import type { Running } from '../turn.ts'
import { made, reveal, tool, type Shared } from './tool.ts'

const Wish = z.strictObject({
  kind: z.enum(['project', 'area', 'channel', 'cycle', 'module', 'label']),
  name: Label.describe('The one that is there, or the name of a new one'),
  rename: Label.optional(),
  public: z
    .boolean()
    .optional()
    .describe('Channels: everybody in the team can read it. Without it only those invited'),
  everywhere: z.literal(true).optional().describe('Channels: outside of any project'),
  start: z.iso.date().nullable().optional().describe('Cycles'),
  end: z.iso.date().nullable().optional().describe('Cycles'),
  description: z.string().max(10000).optional().describe('Projects and modules'),
  color: Color.optional().describe('Labels'),
  remove: z.literal(true).optional().describe('Cycles, modules and labels')
})
type Wish = z.output<typeof Wish>
type Kind = Wish['kind']
const fields: Record<Kind, string[]> = {
  project: ['rename', 'description'],
  area: ['rename'],
  channel: ['rename', 'public', 'everywhere'],
  cycle: ['rename', 'start', 'end', 'remove'],
  module: ['rename', 'description', 'remove'],
  label: ['rename', 'color', 'remove']
}
const tables = { cycle: 'cycles', module: 'modules', label: 'labels' } as const
const called = { area: 'work area' } as Partial<Record<Kind, string>>

/** What one call has done so far. */
type Done = {
  /** What a new area or label belongs to: the open project, or one that was just made. */
  project: string
  links: AssistantLink[]
  projects: AssistantLink[]
  channels: AssistantLink[]
}

const refuse = (why: string): never => {
  throw new Refused(why)
}
const needed = (project: string) =>
  project || refuse('Open or create a project first. Only projects and channels everywhere do without.')
const names = (rows: { name: string }[]) =>
  'There are: ' + (rows.map((row) => scrub(row.name)).join(', ') || 'none')
function check(wish: Wish) {
  const { kind, name, ...given } = wish
  if (given.remove && !fields[kind].includes('remove'))
    refuse('The user removes a project, work area or channel themself, in the app.')
  const odd = Object.keys(given).filter((key) => !fields[kind].includes(key))
  if (odd.length)
    refuse(
      `${odd.join(', ')} does not fit a ${called[kind] ?? kind}. It takes name, ${fields[kind].join(', ')}.`
    )
  if (given.remove && Object.keys(given).length > 1) refuse('remove goes alone, without other fields.')
  if ([name, given.rename, given.description].some((value) => value && scrub(value) !== value))
    refuse('This looks like it holds a secret. Not saved.')
}

export const placeTools = ({ ctx }: Shared) => {
  const { db } = ctx

  async function project(run: Running, done: Done, wish: Wish) {
    const { a } = run
    const rows = await db.rows<{ id: string; name: string; description: string; key: string }>(
      sql`SELECT id,name,description,key_prefix AS "key" FROM projects
        WHERE workspace_id=${a.workspaceId} AND archived_at IS NULL ORDER BY name,id`
    )
    const found = rows.filter((row) => same(row.name, wish.name))
    if (found.length > 1)
      refuse(
        'Several projects are called that, with the keys ' +
          found.map((row) => row.key).join(', ') +
          '. The user renames one in the app.'
      )
    const [row] = found
    if (!row) {
      if (wish.rename) refuse('There is no such project. ' + names(rows))
      await ctx.security.guard(a, { tier: 1, action: 'project.create', label: tr('Create project') })
      const { id, name } = await createProject(ctx, a, {
        name: wish.name,
        description: wish.description ?? ''
      })
      const link: AssistantLink = { kind: 'project', projectId: id, label: name }
      done.project = id
      done.links.push(link)
      done.projects.push(link)
      return 'made'
    }
    const renamed = wish.rename && wish.rename !== row.name ? wish.rename : undefined
    const described = wish.description !== undefined && wish.description !== row.description
    if (!renamed && !described) return 'is there already'
    await membership(db, a, a.workspaceId, true, row.id)
    if (renamed) done.links.push(await renameProject(ctx, a, row.id, renamed, run.undoable))
    if (described) await describe(run, row.id, row.description, wish.description!)
    return renamed ? `renamed to “${renamed}”` : 'changed'
  }

  async function describe(run: Running, id: string, before: string, after: string) {
    const { a } = run
    const put = async (value: string, from: string) => {
      await ctx.security.guard(a, {
        tier: 1,
        action: 'project.edit',
        projectId: id,
        label: tr('Change the project description')
      })
      const row = await db.one(
        sql`UPDATE projects SET description=${value} WHERE id=${id} AND workspace_id=${a.workspaceId}
          AND description=${from} RETURNING id`
      )
      if (!row) fail(409, 'edit_conflict')
      await catalogChanged(ctx, a, id)
    }
    await put(after, before)
    run.undoable({
      what: tr('Project'),
      ids: [id],
      verb: tr('changed§issue'),
      back: () => put(before, after)
    })
  }

  async function area(run: Running, done: Done, wish: Wish) {
    const { a } = run
    const p = needed(done.project)
    const rows = await db.rows<{ id: string; name: string }>(
      sql`SELECT id,name FROM project_areas WHERE project_id=${p} AND user_id=${a.user.id}
        ORDER BY created_at,id`
    )
    // The first one is made by the app and goes by a name in the person's language.
    const all = [{ id: 'main', name: tr('Main') }, ...rows.filter((row) => row.id !== 'main')]
    if (all.some((row) => same(row.name, wish.name))) {
      if (wish.rename) refuse('Work areas cannot be renamed.')
      return 'is there already'
    }
    if (wish.rename) refuse('There is no such work area. ' + names(all))
    await ctx.security.guard(a, {
      tier: 1,
      action: 'project.edit',
      projectId: p,
      label: tr('Create work area')
    })
    const made = await createArea(ctx, a, p, { name: wish.name }, randomUUID())
    done.links.push({ kind: 'area', projectId: p, areaId: made.id, label: made.name })
    run.undoable({
      what: tr('Work area'),
      ids: [made.id],
      verb: tr('created'),
      back: () => removeArea(run, p, made.id)
    })
    return 'made'
  }

  /** Only as long as nobody has put a tab, a session or a file into it. */
  async function removeArea(run: Running, p: string, id: string) {
    const { a } = run
    await membership(db, a, a.workspaceId, true, p)
    const mine = sql`project_id=${p} AND user_id=${a.user.id}`
    const row = await db.one<{ folder: string | null }>(
      sql`SELECT folder FROM project_areas WHERE ${mine} AND id=${id}`
    )
    if (!row) return
    const { tabs } = await getTabs(db, { ...a, areaId: id }, p)
    const sessions = await db.one(sql`SELECT 1 FROM session_anchors WHERE ${mine} AND area_id=${id}`)
    if (sessions || tabs.some((tab) => !['board', 'issues', 'channels'].includes(tab.id)))
      fail(409, 'edit_conflict')
    // A folder with something in it stays, and so does its area.
    if (row.folder)
      await rmdir(row.folder).catch((error) => {
        if (error.code !== 'ENOENT') fail(409, 'edit_conflict')
      })
    await db.rows(sql`DELETE FROM project_areas WHERE ${mine} AND id=${id}`)
    await catalogChanged(ctx, a, p)
  }

  async function channel(run: Running, done: Done, wish: Wish) {
    const { a } = run
    const p = wish.everywhere ? undefined : needed(done.project)
    const name = wish.name.replace(/^#/, '')
    const to = wish.rename?.replace(/^#/, '')
    const named = (rooms: Channel[]) => rooms.filter((room) => same(room.name, name))
    let rooms = await listAssistantChannels(db, a, p)
    // One outside of any project may be renamed from within one.
    if (to && p && !named(rooms).length) rooms = [...rooms, ...(await listAssistantChannels(db, a))]
    const found = named(rooms)
    if (found.length > 1)
      refuse(
        'Several channels are called that: ' +
          found.map((room) => `#${room.name} (${room.kind})`).join(', ') +
          '. The user renames one in the app.'
      )
    const [room] = found
    if (room) {
      const kind = wish.public === undefined ? room.kind : wish.public ? 'public' : 'private'
      if (kind !== room.kind)
        refuse(`It is there already as a ${room.kind} channel. Who can read it cannot be changed.`)
      if (!to || to === room.name) return 'is there already'
      done.links.push(await renameRoom(ctx, a, room, to, run.undoable))
      return `renamed to #${to}`
    }
    if (to) refuse('There is no such channel. ' + names(rooms))
    const { channel: made, created } = await ensureAssistantChannel(ctx, a, p, randomUUID(), {
      name,
      kind: wish.public ? 'public' : 'private'
    })
    if (!created) return 'is there already'
    const link: AssistantLink = { kind: 'channel', id: made.id, label: '#' + made.name }
    done.links.push(link)
    done.channels.push(link)
    run.undoable({
      what: tr('Channel'),
      ids: [made.id],
      verb: tr('created'),
      back: () => removeChannel(run, made)
    })
    return 'made'
  }

  /** Put away, unless somebody has written in it or renamed it since. */
  async function removeChannel(run: Running, made: Channel) {
    const { a } = run
    await ctx.security.guard(a, {
      tier: 1,
      action: 'channel.edit',
      projectId: made.projectId ?? undefined,
      label: tr('Put a channel away')
    })
    await db.transaction(async (tx) => {
      const room = await getChannel(tx, a, made.id, true)
      const written = await tx.one(
        sql`SELECT 1 FROM messages WHERE channel_id=${made.id} AND deleted_at IS NULL`
      )
      if (written || room.name !== made.name || room.createdBy !== a.user.id) fail(409, 'edit_conflict')
      await tx.rows(sql`UPDATE channels SET archived_at=${new Date().toISOString()} WHERE id=${made.id}`)
    })
    await announce(ctx, a, { type: 'channel:changed', channelId: made.id })
  }

  /** Cycles, modules and labels. */
  async function group(run: Running, done: Done, wish: Wish, touched: Set<string>) {
    const { a } = run
    const p = needed(done.project)
    const kind = wish.kind as Group['kind']
    await membership(db, a, a.workspaceId, true, p)
    const rows = await db.rows<Record<string, string | null> & { id: string; name: string }>(
      sql`SELECT * FROM ${sql.identifier(tables[kind])} WHERE project_id=${p} ORDER BY name,id`
    )
    const found = rows.filter((row) => same(row.name, wish.name))
    if (found.length > 1) {
      const apart = found.map((row) =>
        kind === 'cycle'
          ? `${row.start_date ?? 'no start'} to ${row.end_date ?? 'no end'}`
          : kind === 'label'
            ? row.color
            : scrub(row.description ?? '').slice(0, 60) || 'no description'
      )
      refuse(`Several are called that (${apart.join('; ')}). The user renames one in the app.`)
    }
    if (wish.rename && !found.length) refuse(`There is no such ${kind}. ${names(rows)}`)
    const lost = wish.remove && found[0] ? await holding(kind, found[0].id) : 0
    if (!touched.has(p))
      await ctx.security.guard(a, {
        tier: 1,
        action: 'issue.edit',
        projectId: p,
        label: tr('Change cycles, modules and labels')
      })
    touched.add(p)
    const { did, back } = await changeGroup(ctx, a, p, { ...wish, kind })
    if (back)
      run.undoable({
        what: tr('Project'),
        ids: [p],
        verb: tr('changed§issue'),
        back: () => back().finally(() => catalogChanged(ctx, a, p))
      })
    if (did === 'same') return 'is there already'
    if (did === 'removed') return `removed, ${lost} ${lost === 1 ? 'issue loses' : 'issues lose'} it`
    return did === 'changed' && wish.rename && wish.rename !== found[0].name
      ? `renamed to “${wish.rename}”`
      : did
  }

  async function holding(kind: Group['kind'], id: string) {
    const [{ count }] = await db.rows<{ count: number }>(
      kind === 'label'
        ? sql`SELECT CAST(count(*) AS INTEGER) AS count FROM issue_labels l
            JOIN active_issues i ON i.id=l.issue_id WHERE l.label_id=${id}`
        : sql`SELECT CAST(count(*) AS INTEGER) AS count FROM active_issues
            WHERE ${sql.identifier(kind + '_id')}=${id}`
    )
    return count
  }

  return {
    set_up: tool({
      doing: word('Setting it up'),
      about: ({ things }) => things.map((thing) => thing.rename ?? thing.name).join(', '),
      shows: {
        // Into a work area or a new private room nobody else looks.
        async words({ things }, { p }) {
          const there = await listed(db, p)
          return things
            .filter(({ kind, rename, public: open }) =>
              kind === 'channel' ? open || rename : kind !== 'area'
            )
            .flatMap(({ name, rename, description }) => [
              rename ?? (there(name) ? undefined : name),
              description
            ])
        }
      },
      description:
        'Make, rename, change or remove what a project is made of: projects, work areas, channels, cycles, modules, labels. Issues go into cycles and modules with write_issues. The user can take it back, so do not ask first.',
      args: z.strictObject({
        things: z.array(Wish).min(1).max(20)
      }),
      async run(run, { things }) {
        const done: Done = { project: run.p, links: [], projects: [], channels: [] }
        const touched = new Set<string>()
        const lines: string[] = []
        let failed = 0
        // One after the other: a new project takes what is listed after it.
        for (const wish of things) {
          const noun = called[wish.kind] ?? wish.kind
          const label =
            wish.kind === 'channel'
              ? `channel #${scrub(wish.name.replace(/^#/, ''))}`
              : `${noun} “${scrub(wish.name)}”`
          try {
            check(wish)
            const does =
              wish.kind === 'project'
                ? project
                : wish.kind === 'area'
                  ? area
                  : wish.kind === 'channel'
                    ? channel
                    : group
            lines.push(label + ' ' + (await does(run, done, wish, touched)))
          } catch (error) {
            if (run.input.signal.aborted) throw error
            const code = (error as { code?: string }).code
            const why = error instanceof Refused ? error.message : `Not possible (${code ?? 'failed'}).`
            lines.push(`${label} refused: ${why}`)
            failed++
          }
        }
        if (done.links.length) made(run, done.links)
        const [show] = done.projects.length ? done.projects : done.channels
        if (show && (done.projects.length || done.channels.length === 1)) reveal(run, show)
        return {
          status: failed === things.length ? 'refused' : 'result',
          ...(done.project !== run.p
            ? { message: 'What is listed after a new project went into it.' }
            : {}),
          text: lines.join('\n')
        }
      }
    })
  }
}
