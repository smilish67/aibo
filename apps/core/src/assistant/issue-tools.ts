import { randomUUID } from 'node:crypto'
import { Label, type AssistantLink } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { localDay } from '../apps/clock.ts'
import { deeds } from '../arcadia/deeds.ts'
import { dropProjectFile } from '../desk/files.ts'
import { membership } from '../security/identity.ts'
import { states } from '../work/catalog.ts'
import { announce, getChannel } from '../work/common.ts'
import { writableChannel } from '../work/buzz.ts'
import { addComment, changed, createIssue, editIssue, issue } from '../work/issues.ts'
import { message } from '../work/messages.ts'
import {
  catalogChanged,
  lockProject,
  restoreTrash,
  trashCatalog,
  trashIssue
} from '../work/plane-trash.ts'
import type { Detailed } from '../work/plane-details.ts'
import { issueLink, issueTitle } from './issue-link.ts'
import { sharedFile, type Found } from './app-files.ts'
import type { Observation } from './turn.ts'
import { fit } from './edit-document.ts'
import { scrub } from '../secrets.ts'
import { issueLine, issueRows, type IssueRow } from './tools/lines.ts'
import type { IssueWish } from './tools/issues.ts'
import { backwards, type Change } from './undo.ts'

// Makes and changes issues. Each wish comes about whole or not at all, and everything of one call
// goes back in one step.

const same = (a: string, b: string) =>
  a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()
type Patch = Partial<Detailed> & { attachmentIds?: string[]; archived?: boolean }
/** What a field held before, in the form in which it is saved. */
const was = (row: Detailed, field: keyof Patch) =>
  field === 'attachmentIds'
    ? row.attachments.map((f) => f.id)
    : field === 'archived'
      ? !!row.archivedAt
      : row[field]
const said: Partial<Record<keyof Patch, string>> = {
  descriptionMd: 'description',
  attachmentIds: 'files',
  parentId: 'parent',
  relatedIds: 'related',
  cycleId: 'cycle',
  moduleId: 'module',
  assigneeIds: 'assignees',
  stateId: 'state',
  labelIds: 'labels',
  startDate: 'start',
  dueDate: 'due'
}
/** What a new issue is compared with, so that only what was asked for is filled in. */
const blank = {
  title: '',
  descriptionMd: '',
  stateId: '',
  priority: 'none',
  startDate: null,
  dueDate: null,
  assigneeIds: [],
  labelIds: [],
  relatedIds: [],
  links: [],
  attachments: [],
  parentId: null,
  cycleId: null,
  moduleId: null
} as unknown as Detailed

/** Lists keep what others added or took off meanwhile. Anything else goes back only while it still
 * says what Aibo wrote there. */
async function putBack(ctx: Context, a: Actor, id: string, before: Patch, after: Patch) {
  const now = await issue(ctx.db, a, id)
  const patch: Record<string, unknown> = {}
  let left = false
  for (const field of Object.keys(before) as (keyof Patch)[]) {
    const [old, mine, current] = [before[field], after[field], was(now, field)]
    if (Array.isArray(old) && Array.isArray(mine) && Array.isArray(current)) {
      const list = current as unknown[]
      patch[field] = [
        ...list.filter((x) => old.includes(x as never) || !mine.includes(x as never)),
        ...old.filter((x) => !mine.includes(x as never) && !list.includes(x))
      ]
    } else if (JSON.stringify(current) === JSON.stringify(mine)) patch[field] = old
    else left = true
  }
  if (Object.keys(patch).length) await editIssue(ctx, a, id, patch, now)
  if (left) throw Object.assign(Error('edit_conflict'), { code: 'edit_conflict' })
}
const written = [
  'title',
  'descriptionMd',
  'stateId',
  'priority',
  'startDate',
  'dueDate',
  'assigneeIds',
  'labelIds',
  'links',
  'attachmentIds',
  'cycleId',
  'moduleId',
  'archived'
] as const
/** Somebody went on working on it, so it is no longer only Aibo's. */
async function workedOn(ctx: Context, row: Detailed, now: Detailed) {
  if (written.some((field) => JSON.stringify(was(row, field)) !== JSON.stringify(was(now, field))))
    return true
  return !!(await ctx.db.one(
    sql`SELECT 1 FROM issue_comments WHERE issue_id=${row.id} AND author_type<>'aibo'`
  ))
}
class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why)
}
const clean = (value: string) =>
  scrub(value) === value ? value : refuse('This looks like it holds a secret. Not saved.')
const colors = ['#888cff', '#64c69b', '#ebba61', '#e58c94', '#64b4e8', '#c18ce0']
const webAddress = (value: string) => {
  const url = URL.canParse(value) ? new URL(value) : undefined
  return url && /^https?:$/.test(url.protocol) && !url.username && !url.password
    ? value
    : refuse('This is no web address: ' + value)
}
/** `-bug` takes bug off. Anything else is added. */
function split(entries: string[]) {
  const off = entries.filter((entry) => entry.startsWith('-')).map((entry) => entry.slice(1).trim())
  return { on: entries.filter((entry) => !entry.startsWith('-')), off }
}

type Outcome = {
  name: string
  id?: string
  added?: boolean
  did: string[]
  binned?: boolean
  refused?: string
}
export type Written = { observation: Observation; made: AssistantLink[]; changed: AssistantLink[] }

/** The issue with this key in the project, read with the right to change it. */
async function resolveIssue(ctx: Context, a: Actor, p: string, key: string) {
  await membership(ctx.db, a, a.workspaceId, true, p)
  const wanted = key.toUpperCase()
  const found = await ctx.db.one<{ id: string }>(
    sql`SELECT id FROM active_issues WHERE project_id=${p} AND issue_key=${wanted}`
  )
  if (!found) return
  const row = await issue(ctx.db, a, found.id)
  if (row.projectId !== p || row.issueKey !== wanted) fail(404, 'unknown_issue')
  return row
}

export async function writeIssues(
  ctx: Context,
  a: Actor,
  p: string,
  wishes: IssueWish[],
  {
    undoable,
    file = async () => undefined
  }: {
    undoable: (change: Change) => void
    /** Finds a file the way every tool of Aibo names one. */
    file?: (ref: string) => Promise<Found | undefined>
  }
): Promise<Written> {
  await membership(ctx.db, a, a.workspaceId, true, p)
  for (const [action, label, needed] of [
    ['issue.create', tr('Create issue'), wishes.some((wish) => !wish.key)],
    ['issue.edit', tr('Change issue'), wishes.some((wish) => wish.key)]
  ] as const)
    if (needed) await ctx.security.guard(a, { tier: 1, action, projectId: p, label })
  const steps = await ctx.db.transaction((tx) => states(tx, p))
  const stateId = (name: string) =>
    (steps.find((s) => same(s.name, name)) ?? steps.find((s) => s.stateGroup === name.toLowerCase()))
      ?.id ?? refuse('States here: ' + steps.map((s) => s.name).join(', '))

  const newLabels: string[] = []
  async function labelIds(entries: string[]) {
    const known = await ctx.db.rows<{ id: string; name: string }>(
      sql`SELECT id,name FROM labels WHERE project_id=${p}`
    )
    const before = known.length
    const on: string[] = []
    const off: string[] = []
    for (const entry of entries) {
      let label = known.find((l) => same(l.name, entry))
      if (!label && entry.startsWith('-')) {
        const gone = known.find((l) => same(l.name, entry.slice(1)))
        if (gone) off.push(gone.id)
        continue
      }
      if (!label) {
        const name = Label.safeParse(entry).data ?? refuse('A label name has 200 letters at most.')
        label = { id: randomUUID(), name: clean(name) }
        await ctx.db.rows(sql`INSERT INTO labels(id,project_id,name,color)
          VALUES(${label.id},${p},${label.name},${colors[known.length % colors.length]})`)
        known.push(label)
        newLabels.push(label.id)
      }
      on.push(label.id)
    }
    if (known.length > before) await catalogChanged(ctx, a, p)
    return { on, off }
  }

  // A cycle or a module nobody made yet begins with the first issue in it.
  const newGroups: { table: 'cycles' | 'modules'; id: string }[] = []
  async function groupId(table: 'cycles' | 'modules', name: string) {
    const rows = await ctx.db.rows<{ id: string; name: string }>(
      sql`SELECT id,name FROM ${sql.identifier(table)} WHERE project_id=${p} ORDER BY name,id`
    )
    const known = rows.find((row) => same(row.name, name))
    if (known) return known.id
    const id = randomUUID()
    await ctx.db.rows(
      table === 'cycles'
        ? sql`INSERT INTO cycles(id,project_id,name,status) VALUES(${id},${p},${clean(name)},'planned')`
        : sql`INSERT INTO modules(id,project_id,name) VALUES(${id},${p},${clean(name)})`
    )
    newGroups.push({ table, id })
    await catalogChanged(ctx, a, p)
    return id
  }
  const newFiles: string[] = []
  /** What came into being only for this wish goes with it. */
  function forgetNew() {
    const old = [
      ...newLabels.splice(0).map((id) => ({ table: 'labels' as const, id })),
      ...newGroups.splice(0)
    ]
    const copies = newFiles.splice(0)
    if (!old.length && !copies.length) return
    return async () => {
      for (const id of copies) await dropProjectFile(ctx, a, p, id)
      for (const { table, id } of old) {
        const column = sql.identifier(table === 'cycles' ? 'cycle_id' : 'module_id')
        const used = await ctx.db.one(
          table === 'labels'
            ? sql`SELECT 1 FROM issue_labels l JOIN active_issues i ON i.id=l.issue_id WHERE l.label_id=${id}`
            : sql`SELECT 1 FROM active_issues WHERE ${column}=${id}`
        )
        if (used) continue
        // An issue in the bin may still belong to it, so it goes there as well.
        const binned = await ctx.db.one(
          table === 'labels'
            ? sql`SELECT 1 FROM issue_labels WHERE label_id=${id}`
            : sql`SELECT 1 FROM issues WHERE ${column}=${id}`
        )
        if (binned) await trashCatalog(ctx, a, p, table, id)
        else
          await ctx.db.rows(sql`DELETE FROM ${sql.identifier(table)} WHERE id=${id} AND project_id=${p}`)
      }
      if (old.length) await catalogChanged(ctx, a, p)
    }
  }

  async function found(key: string) {
    return (
      (await resolveIssue(ctx, a, p, key.replace(/^#/, ''))) ??
      refuse('There is no issue ' + key + ' in this project.')
    )
  }
  async function issueIds(keys: string[]) {
    const ids = []
    for (const key of keys) ids.push((await found(key)).id)
    return ids
  }
  async function memberIds(wanted: string[]) {
    const members = await ctx.db.rows<{ id: string; name: string }>(
      sql`SELECT u.id,u.name FROM users u JOIN workspace_members w ON w.user_id=u.id
        WHERE w.workspace_id=${a.workspaceId} ORDER BY u.name,u.id`
    )
    return [
      ...new Set(
        wanted.map((name) =>
          same(name, 'me')
            ? a.user.id
            : (members.find((m) => same(m.name, name))?.id ??
              refuse('Members here: ' + scrub(members.map((m) => m.name).join(', '))))
        )
      )
    ]
  }
  async function fileId(found: Found) {
    if (found.locked) refuse(found.name + ' holds keys. It stays where it is.')
    if (found.closed !== undefined)
      refuse(
        found.name + ' hangs in a private room. The issue is for everybody, so the user has to add it.'
      )
    const { id, copied } = await sharedFile(ctx, a, p, found)
    if (copied) newFiles.push(id)
    return id
  }
  async function attachments(row: Detailed, entries: string[]) {
    const off = new Set<string>()
    const on: string[] = []
    const has = () => 'Its files: ' + (row.attachments.map((f) => f.filename).join(', ') || 'none')
    for (const entry of entries) {
      const gone = entry.startsWith('-')
        ? row.attachments.filter((f) => f.id === entry.slice(1) || same(f.filename, entry.slice(1)))
        : []
      if (gone.length) for (const f of gone) off.add(f.id)
      else {
        const added = await file(entry)
        if (!added)
          refuse(
            entry.startsWith('-') ? has() : 'There is no file ' + entry + '. Look for it with find.'
          )
        on.push(await fileId(added!))
      }
    }
    return [...new Set([...row.attachments.map((f) => f.id).filter((id) => !off.has(id)), ...on])]
  }
  async function description(row: Detailed, wish: IssueWish) {
    if (wish.description !== undefined && wish.changes?.length)
      refuse('Give either the whole description or changes to it, not both.')
    if (wish.description !== undefined) return clean(wish.description)
    if (!wish.changes?.length) return
    const checked = await fit(row.descriptionMd, wish.changes)
    if (checked.problem) refuse('In the description: ' + checked.problem)
    let text = row.descriptionMd
    for (const { start, end, change } of checked.spans!.sort((x, y) => y.start - x.start))
      text = text.slice(0, start) + clean(change.new) + text.slice(end)
    // A secret that was there before is no reason to refuse a tick.
    if (scrub(row.descriptionMd) === row.descriptionMd) clean(text)
    return text
  }

  /** Only what differs from how the issue is. */
  async function patchFor(row: Detailed, wish: IssueWish, parent: string | null | undefined) {
    const patch: Patch = {}
    if (wish.title) patch.title = clean(wish.title)
    if (wish.priority) patch.priority = wish.priority
    if (wish.start !== undefined) patch.startDate = wish.start
    if (wish.due !== undefined) patch.dueDate = wish.due
    const start = patch.startDate === undefined ? row.startDate : patch.startDate
    const end = patch.dueDate === undefined ? row.dueDate : patch.dueDate
    if (start && end && end < start)
      refuse('The deadline, ' + end + ', would be before its start, ' + start + '.')
    if (wish.state) patch.stateId = stateId(wish.state)
    const text = await description(row, wish)
    if (text !== undefined) patch.descriptionMd = text
    if (wish.assignees) patch.assigneeIds = await memberIds(wish.assignees)
    if (parent !== undefined) patch.parentId = parent
    if (wish.related) {
      const { on, off } = split(wish.related)
      const gone = await issueIds(off)
      patch.relatedIds = [...new Set([...row.relatedIds, ...(await issueIds(on))])].filter(
        (id) => !gone.includes(id)
      )
    }
    if (wish.links) {
      const { on, off } = split(wish.links)
      patch.links = [...new Set([...row.links, ...on.map(webAddress).map(clean)])].filter(
        (link) => !off.includes(link)
      )
    }
    if (wish.files) patch.attachmentIds = await attachments(row, wish.files)
    if (wish.cycle !== undefined) patch.cycleId = wish.cycle ? await groupId('cycles', wish.cycle) : null
    if (wish.module !== undefined)
      patch.moduleId = wish.module ? await groupId('modules', wish.module) : null
    if (wish.labels) {
      const { on, off } = await labelIds(wish.labels)
      patch.labelIds = [...new Set([...row.labelIds, ...on])].filter((id) => !off.includes(id))
    }
    for (const field of Object.keys(patch) as (keyof Patch)[])
      if (JSON.stringify(patch[field]) === JSON.stringify(was(row, field))) delete patch[field]
    return patch
  }

  /** The message a new issue comes from. Words of a private room are not carried into it. */
  async function source(wish: IssueWish) {
    const row = await message(ctx.db, a, wish.message!).catch(() =>
      refuse('There is no message with the id ' + wish.message + ' that you can see.')
    )
    const room = await getChannel(ctx.db, a, row.channelId)
    if (room.projectId && room.projectId !== p) refuse('That message belongs to another project.')
    const open = room.kind === 'public'
    if (!open && (wish.description !== undefined || wish.comment !== undefined))
      refuse(
        'That message is from a private room and the issue is for everybody. Give a title only. The user can add the rest.'
      )
    return { id: row.id, channel: room.id, content: open ? row.contentMd : undefined }
  }

  /** `#1` is the issue of the first wish of this call. */
  function parentOf(wish: IssueWish, earlier: Outcome[]) {
    const order = /^#(\d+)$/.exec(wish.parent ?? '')?.[1]
    if (!order) return
    const meant = earlier[Number(order) - 1]
    if (!meant) refuse('The parent has to come before its parts in this call.')
    return meant!.id ?? refuse('Wish ' + order + ' of this call did not come about, so it has no parts.')
  }
  async function parentId(wish: IssueWish, earlier: Outcome[]) {
    if (wish.parent === undefined) return
    if (!wish.parent) return null
    return parentOf(wish, earlier) ?? (await found(wish.parent)).id
  }

  const mine = deeds(ctx, a)
  /** It may have been taken out and binned again since, so the place in the bin is looked up. */
  async function unbin(id: string) {
    const now = await ctx.db.one<{ trash: string | null }>(
      sql`SELECT trash_id AS trash FROM issues WHERE id=${id} AND project_id=${p}`
    )
    if (now?.trash) await restoreTrash(ctx, a, p, now.trash)
  }
  /** Saves fields and notes how they go back. */
  async function edit(row: Detailed, patch: Patch, undo: (() => Promise<unknown>)[]) {
    const fields = Object.keys(patch) as (keyof Patch)[]
    const seen = (row: Detailed) =>
      Object.fromEntries(fields.map((field) => [field, was(row, field)])) as Patch
    const before = seen(row)
    const saved = await editIssue(ctx, a, row.id, patch, row)
    const after = seen(saved)
    undo.push(() => putBack(ctx, a, row.id, before, after))
    return saved
  }
  async function comment(row: Detailed, text: string, undo: (() => Promise<unknown>)[]) {
    const { id } = await addComment(ctx, a, row.id, text, 'aibo')
    undo.push(async () => {
      await ctx.db.rows(sql`DELETE FROM issue_comments WHERE id=${id} AND issue_id=${row.id}`)
      await changed(ctx, a, row)
    })
  }

  async function add(wish: IssueWish, earlier: Outcome[], undo: (() => Promise<unknown>)[]) {
    if (!wish.title) refuse('A new issue needs a title. To change one, give its key.')
    if (wish.changes?.length) refuse('A new issue has no text to change yet. Give its description.')
    if (wish.bin) refuse('A new one cannot go into the bin.')
    const from = wish.message ? await source(wish) : undefined
    const note = wish.comment && clean(wish.comment)
    const patch = await patchFor(blank, wish, await parentId(wish, earlier))
    if (from?.content && from.content !== patch.title && patch.descriptionMd === undefined)
      patch.descriptionMd = from.content
    let row = await ctx.db.transaction(async (tx) => {
      await lockProject(tx, a, p)
      if (from) {
        await getChannel(tx, a, from.channel, true)
        await writableChannel(tx, from.channel)
        const now = await message(tx, a, from.id, from.channel)
        if (now.linkedIssueId) refuse('That message is linked to an issue already.')
      }
      const made = await createIssue(tx, a, p, { ...patch, title: patch.title! })
      if (from) await tx.rows(sql`UPDATE messages SET linked_issue_id=${made.id} WHERE id=${from.id}`)
      return made
    })
    await changed(ctx, a, row)
    const linked = async () => {
      if (from)
        await announce(ctx, a, { type: 'channel:changed', channelId: from.channel, messageId: from.id })
    }
    await linked()
    let final = row
    undo.push(async () => {
      const now = await issue(ctx.db, a, row.id).catch(() => undefined)
      if (!now) return
      if (await workedOn(ctx, final, now))
        throw Object.assign(Error('edit_conflict'), { code: 'edit_conflict' })
      await trashIssue(ctx, a, p, row.id)
      if (from) {
        await ctx.db.rows(
          sql`UPDATE messages SET linked_issue_id=NULL WHERE id=${from.id} AND linked_issue_id=${row.id}`
        )
        await linked()
      }
    })
    if (note) await comment(row, note, [])
    if (wish.archive) row = await editIssue(ctx, a, row.id, { archived: true }, row)
    final = row
    return { name: row.issueKey, id: row.id, added: true, did: [] }
  }

  async function change(wish: IssueWish, earlier: Outcome[], undo: (() => Promise<unknown>)[]) {
    if (wish.message) refuse('Only a new issue is linked to a message.')
    const key = wish.key!.replace(/^#/, '').toUpperCase()
    const binned = await ctx.db.one<{ id: string; trash: string }>(
      sql`SELECT id,trash_id AS trash FROM issues WHERE project_id=${p} AND issue_key=${key} AND trash_id IS NOT NULL`
    )
    const restore = binned && wish.bin === false
    if (binned && !restore) {
      const { key: _, bin, ...others } = wish
      if (bin && !Object.keys(others).length) return { name: key, id: binned.id, did: [], binned: true }
      refuse('It is in the bin. Give bin false to take it out first.')
    }
    if (restore) {
      await restoreTrash(ctx, a, p, binned.trash)
      undo.push(() => trashIssue(ctx, a, p, binned.id))
    }
    let row = await found(key)
    const note = wish.comment && clean(wish.comment)
    const patch = await patchFor(row, wish, await parentId(wish, earlier))
    const fields = Object.keys(patch) as (keyof Patch)[]
    const unarchive = !!row.archivedAt && wish.archive === false
    if (row.archivedAt && !unarchive && (fields.length || note))
      refuse('It is archived. Bring it back with archive false first.')
    const archive = wish.archive === true && !row.archivedAt
    const known = await mine.look(row.id)
    if (unarchive) row = await edit(row, { archived: false }, undo)
    if (fields.length) row = await edit(row, patch, undo)
    if (note) await comment(row, note, undo)
    if (archive) row = await edit(row, { archived: true }, undo)
    if (wish.bin) {
      await trashIssue(ctx, a, p, row.id)
      undo.push(() => unbin(row.id))
    }
    if (known) await (wish.bin ? mine.drop(row.id) : mine.leave(row.id))
    const did = [
      ...(restore ? ['out of the bin'] : []),
      ...fields.map((field) => said[field] ?? field),
      ...(unarchive ? ['brought back from the archive'] : []),
      ...(archive ? ['archived'] : []),
      ...(note ? ['comment'] : []),
      ...(wish.bin ? ['into the bin'] : [])
    ]
    return { name: row.issueKey, id: row.id, did, binned: !!wish.bin }
  }

  const backs: (() => Promise<unknown>)[] = []
  const done: Outcome[] = []
  for (const wish of wishes) {
    const undo: (() => Promise<unknown>)[] = []
    try {
      done.push(await (wish.key ? change : add)(wish, done, undo))
      const forget = forgetNew()
      if (forget) backs.push(forget)
      backs.push(...undo)
    } catch (error) {
      const forget = forgetNew()
      await backwards([...(forget ? [forget] : []), ...undo]).catch(() => {})
      const code = (error as { code?: string }).code
      if (!(error instanceof Refused) && !code) throw error
      done.push({
        name: wish.key?.toUpperCase() ?? '“' + scrub(wish.title ?? '') + '”',
        did: [],
        refused:
          error instanceof Refused
            ? error.message
            : code === 'edit_conflict'
              ? 'Somebody changed it at this very moment. Look at it again.'
              : 'Not possible (' + code + ').'
      })
    }
  }

  const touched = done.filter((d) => d.added || d.did.length)
  const verb = touched.every((d) => d.added)
    ? tr('created')
    : touched.every((d) => d.binned)
      ? tr('deleted')
      : tr('changed§issue')
  undoable({
    what: tr('Issue'),
    ids: touched.map((d) => d.id!),
    verb,
    back: () => backwards(backs)
  })
  return answer(done)

  /** Each issue as it is now, then what became of it. */
  async function answer(done: Outcome[]): Promise<Written> {
    const rows = new Map<string, IssueRow>()
    const shown = done.filter((d) => d.id && !d.binned).map((d) => d.id!)
    if (shown.length) {
      const where = sql`AND i.id IN (${sql.join(
        shown.map((id) => sql`${id}`),
        sql`,`
      )})`
      for (const row of (await issueRows(ctx.db, a, { project: p, where, limit: shown.length })).rows)
        rows.set(row.id, row)
    }
    const today = localDay(new Date())
    const links = new Map<string, AssistantLink>()
    const lines = []
    for (const outcome of done) {
      if (outcome.refused) {
        lines.push(`${outcome.name}: refused, ${outcome.refused}`)
        continue
      }
      const id = outcome.id!
      if (outcome.binned) {
        lines.push(`${outcome.name} (in the bin)`)
        continue
      }
      // An archived issue is in no list, so its line is only its name.
      const row = rows.get(id)
      const line = row
        ? issueLine(row, today)
        : outcome.name + ' ' + scrub((await issue(ctx.db, a, id)).title)
      const what = outcome.added
        ? 'new'
        : outcome.did.length
          ? 'changed: ' + outcome.did.join(', ')
          : 'it was like that'
      lines.push(`${line} (${what})`)
      links.set(id, issueLink({ id, issueKey: outcome.name }, (await issueTitle(ctx.db, p, id))?.title))
    }
    const linksOf = (which: Outcome[]) =>
      [...new Set(which.map((d) => d.id!))].flatMap((id) => links.get(id) ?? [])
    const added = done.filter((d) => d.added)
    const made = linksOf(added)
    return {
      observation: {
        status: done.every((d) => d.refused) ? 'refused' : 'result',
        text: lines.join('\n')
      },
      made,
      changed: linksOf(done.filter((d) => !d.added && d.did.length)).filter(
        (link) => !made.some((m) => m.label === link.label)
      )
    }
  }
}
