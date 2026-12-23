import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Label, type AssistantLink } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { deeds } from '../arcadia/deeds.ts'
import { membership } from '../security/identity.ts'
import { states } from '../work/catalog.ts'
import { dropProjectFile } from '../desk/files.ts'
import { addComment, changed, createIssue, editIssue, issue } from '../work/issues.ts'
import {
  catalogChanged,
  lockProject,
  restoreTrash,
  trashCatalog,
  trashIssue
} from '../work/plane-trash.ts'
import type { Detailed } from '../work/plane-details.ts'
import { issueLink, issueTitle } from './actions.ts'
import { sharedFile, type Found } from './app-files.ts'
import type { Observation } from './brain-tools.ts'
import { resolveIssue, type IssueContext } from './issue-fields.ts'
import { scrub } from './model.ts'
import { target } from './toolkit.ts'
import { backwards, type Change } from './undo.ts'

// Everything a person can do to an issue, by word: to one of them or to many at once.
const priority = z.enum(['urgent', 'high', 'medium', 'low', 'none'])
const text = z.string().trim().max(20000)
const state = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .describe('Name of a state, or one of backlog, unstarted, started, completed, cancelled')
const labels = z.array(Label).max(12)
const day = z.iso.date()
const keys = z.array(z.string().trim().min(1).max(40)).max(16)
const web = z.array(z.url({ protocol: /^https?$/ }).max(2048)).max(16)
const files = z
  .array(z.string().trim().min(1).max(1000))
  .max(8)
  .describe('Ids from find_files, read_channel or inspect, or paths inside the project folder')
const names = z
  .array(z.string().trim().min(1).max(200))
  .max(8)
  .describe('Names of members. me is the user')
const group = Label.describe('Its name. A new name makes a new one')
export const issueTools = {
  create_issues: {
    description:
      'Create one or more project issues at once, with full details. Prefer this over create for issues.',
    args: z.strictObject({
      issues: z
        .array(
          z.strictObject({
            title: Label,
            description: text.optional().describe('Markdown. Steps to tick are lines of - [ ]'),
            priority: priority.optional(),
            startDate: day.optional(),
            dueDate: day.optional(),
            state: state.optional(),
            labels: labels.optional().describe('A new name makes a new label'),
            assignees: names.optional(),
            parent: z
              .string()
              .trim()
              .min(1)
              .max(40)
              .optional()
              .describe('Key of the issue this is a part of, or #1 for the first issue of this call'),
            related: keys.optional().describe('Keys of issues it has to do with'),
            links: web.optional(),
            files: files.optional(),
            cycle: group.optional(),
            module: group.optional()
          })
        )
        .min(1)
        .max(20)
    })
  },
  change_issues: {
    description:
      'Change issues the way the user asked: one or many, any mix of fields, a comment, or into the bin. Nothing is lost, the user can take all of it back, so do not ask first. Read the description with inspect before you change it.',
    args: z.strictObject({
      issues: z
        .array(
          z.strictObject({
            key: target.describe('Such as P-4. visible is the one on the screen'),
            title: Label.optional(),
            description: text.optional().describe('The whole new description in Markdown'),
            replace: z
              .strictObject({ from: z.string().min(1).max(8000), to: z.string().max(12000) })
              .optional()
              .describe(
                'A part of the description, letter for letter, and what stands there instead. For ticking a box, adding a line, correcting a word'
              ),
            state: state.optional(),
            priority: priority.optional(),
            startDate: day.nullable().optional(),
            dueDate: day.nullable().optional(),
            addLabels: labels.optional().describe('A new name makes a new label'),
            removeLabels: labels.optional(),
            assignees: names.optional().describe('Names of members. me is the user. Empty for nobody'),
            parent: z.string().trim().max(40).nullable().optional().describe('Key. null for none'),
            addRelated: keys.optional(),
            removeRelated: keys.optional(),
            addLinks: web.optional(),
            removeLinks: z.array(z.string().max(2048)).max(16).optional(),
            addFiles: files.optional(),
            removeFiles: files.optional().describe('Ids or names'),
            cycle: group.nullable().optional(),
            module: group.nullable().optional(),
            archive: z.boolean().optional().describe('Out of the lists but kept. false brings it back'),
            comment: z.string().trim().min(1).max(8000).optional().describe('Markdown'),
            remove: z.literal(true).optional().describe('Into the bin')
          })
        )
        .min(1)
        .max(40)
    })
  }
} as const
export type IssueCall = {
  [K in keyof typeof issueTools]: { name: K; args: z.output<(typeof issueTools)[K]['args']> }
}[keyof typeof issueTools]
type Wish = Extract<IssueCall, { name: 'change_issues' }>['args']['issues'][number]
type Result = { observation: Observation; links: AssistantLink[] }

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
  labelIds: 'labels'
}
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
  if (left) fail(409, 'edit_conflict')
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

export async function useIssues(
  ctx: Context,
  a: Actor,
  p: string,
  call: IssueCall,
  source: IssueContext,
  undoable: (change: Change) => void,
  /** Finds a file the way every tool of Aibo names one. */
  file: (ref: string) => Promise<Found | undefined> = async () => undefined
): Promise<Result> {
  await membership(ctx.db, a, a.workspaceId, true, p)
  const making = call.name === 'create_issues'
  await ctx.security.guard(a, {
    tier: 1,
    action: making ? 'issue.create' : 'issue.edit',
    projectId: p,
    label: making ? tr('Create issue') : tr('Change issue')
  })
  const steps = await ctx.db.transaction((tx) => states(tx, p))
  const stateId = (name: string) =>
    (steps.find((s) => same(s.name, name)) ?? steps.find((s) => s.stateGroup === name.toLowerCase()))
      ?.id ?? refuse('States here: ' + steps.map((s) => s.name).join(', '))
  const newLabels: string[] = []
  async function labelIds(names: string[], make: boolean) {
    const known = await ctx.db.rows<{ id: string; name: string }>(
      sql`SELECT id,name FROM labels WHERE project_id=${p}`
    )
    const before = known.length
    const ids = []
    for (const name of names) {
      let label = known.find((l) => same(l.name, name))
      if (!label && make) {
        label = { id: randomUUID(), name: clean(name) }
        await ctx.db.rows(sql`INSERT INTO labels(id,project_id,name,color)
          VALUES(${label.id},${p},${name},${colors[known.length % colors.length]})`)
        known.push(label)
        newLabels.push(label.id)
      }
      if (label) ids.push(label.id)
    }
    if (known.length > before) await catalogChanged(ctx, a, p)
    return ids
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
  /** What came into being only for this change goes with it. */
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
        const used = await ctx.db.one(
          table === 'labels'
            ? sql`SELECT 1 FROM issue_labels WHERE label_id=${id}`
            : sql`SELECT 1 FROM active_issues WHERE ${sql.identifier(table === 'cycles' ? 'cycle_id' : 'module_id')}=${id}`
        )
        if (used) continue
        const column = sql.identifier(table === 'cycles' ? 'cycle_id' : 'module_id')
        // An issue in the bin may still belong to it, so it goes there as well.
        if (table !== 'labels' && (await ctx.db.one(sql`SELECT 1 FROM issues WHERE ${column}=${id}`)))
          await trashCatalog(ctx, a, p, table, id)
        else
          await ctx.db.rows(sql`DELETE FROM ${sql.identifier(table)} WHERE id=${id} AND project_id=${p}`)
      }
      if (old.length) await catalogChanged(ctx, a, p)
    }
  }
  async function issueIds(wanted: string[]) {
    const ids = []
    for (const key of wanted)
      ids.push(
        (await resolveIssue(ctx, a, p, key.toUpperCase(), source))?.id ??
          refuse('There is no issue ' + key + ' here.')
      )
    return [...new Set(ids)]
  }
  async function memberIds(wanted: string[]) {
    const members = await ctx.db.rows<{ id: string; name: string }>(
      sql`SELECT u.id,u.name FROM users u JOIN workspace_members w ON w.user_id=u.id
        WHERE w.workspace_id=${a.workspaceId} ORDER BY u.name,u.id`
    )
    return wanted.map((name) =>
      name === 'me'
        ? a.user.id
        : (members.find((m) => same(m.name, name))?.id ??
          refuse('Members here: ' + members.map((m) => m.name).join(', ')))
    )
  }
  async function fileIds(refs: string[]) {
    const ids = []
    for (const ref of refs) {
      const found = (await file(ref)) ?? refuse('There is no file ' + ref + '. Look with find_files.')
      if (found.locked) refuse(found.name + ' holds keys. It stays where it is.')
      if (found.closed !== undefined)
        refuse(
          found.name + ' hangs in a private room. The issue is for everybody, so the user has to add it.'
        )
      const { id, copied } = await sharedFile(ctx, a, p, found)
      if (copied) newFiles.push(id)
      ids.push(id)
    }
    return ids
  }

  async function create(issues: Extract<IssueCall, { name: 'create_issues' }>['args']['issues']) {
    const drafts: { draft: Parameters<typeof createIssue>[3]; under?: number }[] = []
    for (const [i, wish] of issues.entries()) {
      const { title, description, priority, startDate, dueDate, state, labels, parent } = wish
      if (startDate && dueDate && dueDate < startDate)
        refuse(title + ': the deadline is before its start.')
      const under = /^#(\d+)$/.exec(parent ?? '')?.[1]
      if (under && !(Number(under) >= 1 && Number(under) <= i))
        refuse(title + ': the parent has to come before its parts in this call.')
      drafts.push({
        under: under ? Number(under) - 1 : undefined,
        draft: {
          title: clean(title),
          descriptionMd: description && clean(description),
          priority,
          startDate,
          dueDate,
          stateId: state && stateId(state),
          labelIds: labels && (await labelIds(labels, true)),
          assigneeIds: wish.assignees && (await memberIds(wish.assignees)),
          parentId: parent && !under ? (await issueIds([parent]))[0] : undefined,
          relatedIds: wish.related && (await issueIds(wish.related)),
          links: wish.links?.map(clean),
          attachmentIds: wish.files && (await fileIds(wish.files)),
          cycleId: wish.cycle && (await groupId('cycles', wish.cycle)),
          moduleId: wish.module && (await groupId('modules', wish.module))
        }
      })
    }
    const rows = await ctx.db.transaction(async (tx) => {
      await lockProject(tx, a, p)
      const made: Awaited<ReturnType<typeof createIssue>>[] = []
      for (const { draft, under } of drafts)
        made.push(
          await createIssue(
            tx,
            a,
            p,
            under === undefined ? draft : { ...draft, parentId: made[under].id }
          )
        )
      return made
    })
    const forget = forgetNew()
    for (const row of rows) await changed(ctx, a, row)
    undoable({
      what: tr('Issue'),
      ids: rows.map((row) => row.id),
      verb: tr('created'),
      back: () =>
        backwards([
          async () => forget?.(),
          ...rows.map((row) => async () => {
            const now = await issue(ctx.db, a, row.id).catch(() => undefined)
            if (!now) return
            if (await workedOn(ctx, row, now)) fail(409, 'edit_conflict')
            await trashIssue(ctx, a, p, row.id)
          })
        ])
    })
    return {
      observation: {
        status: 'result' as const,
        data: rows.map((row) => ({ key: row.issueKey, title: row.title }))
      },
      links: rows.map((row) => issueLink(row, row.title))
    }
  }

  async function patchFor(row: Detailed, wish: Wish) {
    const patch: Patch = {}
    if (wish.title) patch.title = clean(wish.title)
    if (wish.priority) patch.priority = wish.priority
    if (wish.startDate !== undefined) patch.startDate = wish.startDate
    if (wish.dueDate !== undefined) patch.dueDate = wish.dueDate
    const start = patch.startDate === undefined ? row.startDate : patch.startDate
    const end = patch.dueDate === undefined ? row.dueDate : patch.dueDate
    if (start && end && end < start)
      refuse('The deadline, ' + end + ', would be before its start, ' + start + '.')
    if (wish.state) patch.stateId = stateId(wish.state)
    if (wish.description !== undefined) patch.descriptionMd = clean(wish.description)
    if (wish.replace) {
      const { from, to } = wish.replace
      const text = patch.descriptionMd ?? row.descriptionMd
      const at = text.indexOf(from)
      if (at < 0 || at !== text.lastIndexOf(from))
        refuse('That text is not in the description exactly once. Read it with inspect first.')
      patch.descriptionMd = clean(text.slice(0, at) + to + text.slice(at + from.length))
    }
    if (wish.addLabels || wish.removeLabels) {
      const off = await labelIds(wish.removeLabels ?? [], false)
      const on = await labelIds(wish.addLabels ?? [], true)
      patch.labelIds = [...new Set([...row.labelIds, ...on])].filter((id) => !off.includes(id))
    }
    if (wish.assignees) patch.assigneeIds = await memberIds(wish.assignees)
    if (wish.parent !== undefined)
      patch.parentId = wish.parent ? (await issueIds([wish.parent]))[0] : null
    if (wish.addRelated || wish.removeRelated) {
      const off = await issueIds(wish.removeRelated ?? [])
      const on = await issueIds(wish.addRelated ?? [])
      patch.relatedIds = [...new Set([...row.relatedIds, ...on])].filter((id) => !off.includes(id))
    }
    if (wish.addLinks || wish.removeLinks) {
      const off = wish.removeLinks ?? []
      patch.links = [...new Set([...row.links, ...(wish.addLinks ?? []).map(clean)])].filter(
        (link) => !off.includes(link)
      )
    }
    if (wish.addFiles || wish.removeFiles) {
      const off = wish.removeFiles ?? []
      const kept = row.attachments.filter(
        (f) => !off.some((ref) => ref === f.id || same(ref, f.filename))
      )
      if (off.length && kept.length === row.attachments.length)
        refuse('Its files: ' + (row.attachments.map((f) => f.filename).join(', ') || 'none'))
      patch.attachmentIds = [
        ...new Set([...kept.map((f) => f.id), ...(await fileIds(wish.addFiles ?? []))])
      ]
    }
    if (wish.cycle !== undefined) patch.cycleId = wish.cycle ? await groupId('cycles', wish.cycle) : null
    if (wish.module !== undefined)
      patch.moduleId = wish.module ? await groupId('modules', wish.module) : null
    for (const field of Object.keys(patch) as (keyof Patch)[])
      if (JSON.stringify(patch[field]) === JSON.stringify(was(row, field))) delete patch[field]
    return patch
  }
  async function change(wishes: Wish[]) {
    const mine = deeds(ctx, a)
    const backs: (() => Promise<unknown>)[] = []
    const done: { key: string; changed?: string[]; same?: true; refused?: string }[] = []
    const links: AssistantLink[] = []
    let removed = 0
    for (const wish of wishes) {
      let key: string = wish.key
      // A wish comes about whole or not at all.
      const steps: (() => Promise<unknown>)[] = []
      try {
        let row =
          (await resolveIssue(ctx, a, p, wish.key, source, true)) ??
          refuse('There is no such issue here.')
        key = row.issueKey
        const { id } = row
        const edit = async (patch: Patch) => {
          const fields = Object.keys(patch) as (keyof Patch)[]
          const seen = (row: Detailed) =>
            Object.fromEntries(fields.map((field) => [field, was(row, field)])) as Patch
          const before = seen(row)
          row = await editIssue(ctx, a, id, patch, row)
          const after = seen(row)
          steps.push(() => putBack(ctx, a, id, before, after))
        }
        const unarchive = !!row.archivedAt && wish.archive === false
        if (row.archivedAt && !unarchive)
          refuse('It is archived. Bring it back with archive false first.')
        const comment = wish.comment && clean(wish.comment)
        const patch = await patchFor(row, wish)
        const fields = Object.keys(patch) as (keyof Patch)[]
        const known = await mine.look(row.id)
        if (unarchive) await edit({ archived: false })
        if (fields.length) await edit(patch)
        if (comment) {
          const { id } = await addComment(ctx, a, row.id, comment, 'aibo')
          steps.push(async () => {
            await ctx.db.rows(sql`DELETE FROM issue_comments WHERE id=${id} AND issue_id=${row.id}`)
            await changed(ctx, a, row)
          })
        }
        const archive = wish.archive === true
        if (archive) await edit({ archived: true })
        if (wish.remove) {
          const { trashId } = await trashIssue(ctx, a, p, row.id)
          removed++
          steps.push(() => restoreTrash(ctx, a, p, trashId))
        } else links.push(issueLink(row, (await issueTitle(ctx.db, p, row.id))?.title))
        if (known) await (wish.remove ? mine.drop(row.id) : mine.leave(row.id))
        const did = [
          ...fields.map((field) => said[field] ?? field),
          ...(unarchive ? ['brought back from the archive'] : []),
          ...(archive ? ['archived'] : []),
          ...(comment ? ['comment'] : []),
          ...(wish.remove ? ['removed'] : [])
        ]
        done.push(did.length ? { key, changed: did } : { key, same: true })
        const forget = forgetNew()
        if (forget) backs.push(forget)
        backs.push(...steps)
      } catch (error) {
        const forget = forgetNew()
        await backwards([...(forget ? [forget] : []), ...steps]).catch(() => {})
        const code = (error as { code?: string }).code
        if (!(error instanceof Refused) && !code) throw error
        done.push({
          key,
          refused:
            error instanceof Refused
              ? error.message
              : code === 'edit_conflict'
                ? 'Somebody changed it at this very moment. Look at it again.'
                : 'Not possible (' + code + ').'
        })
      }
    }
    const touched = done.filter((d) => d.changed)
    undoable({
      what: tr('Issue'),
      ids: touched.map((d) => d.key),
      verb: removed === touched.length ? tr('deleted') : tr('changed§issue'),
      back: () => backwards(backs)
    })
    return {
      observation: {
        status: done.every((d) => d.refused) ? ('refused' as const) : ('result' as const),
        data: done
      },
      links
    }
  }
  try {
    return await (call.name === 'create_issues' ? create(call.args.issues) : change(call.args.issues))
  } catch (error) {
    await forgetNew()?.().catch(() => {})
    if (!(error instanceof Refused)) throw error
    return { observation: { status: 'refused', message: error.message }, links: [] }
  }
}
