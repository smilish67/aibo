import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Label, type AssistantLink } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { deeds } from '../arcadia/deeds.ts'
import { membership } from '../security/identity.ts'
import { states } from '../work/catalog.ts'
import { addComment, changed, createIssue, editIssue } from '../work/issues.ts'
import { catalogChanged, restoreTrash, trashIssue } from '../work/plane-trash.ts'
import type { Detailed } from '../work/plane-details.ts'
import { issueLink, issueTitle } from './actions.ts'
import type { Observation } from './brain-tools.ts'
import { resolveIssue, type IssueContext } from './issue-fields.ts'
import { scrub } from './model.ts'
import { target } from './toolkit.ts'
import type { Change } from './undo.ts'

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
            dueDate: z.iso.date().optional(),
            state: state.optional(),
            labels: labels.optional().describe('A new name makes a new label')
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
            dueDate: z.iso.date().nullable().optional(),
            addLabels: labels.optional().describe('A new name makes a new label'),
            removeLabels: labels.optional(),
            assignees: z
              .array(z.string().trim().min(1).max(200))
              .max(8)
              .optional()
              .describe('Names of members. me is the user. Empty for nobody'),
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
  undoable: (change: Change) => void
): Promise<Result> {
  await membership(ctx.db, a, a.workspaceId, true, p)
  const making = call.name === 'create_issues'
  await ctx.security.guard(a, {
    tier: 1,
    action: making ? 'issue.create' : 'issue.edit',
    projectId: p,
    label: making ? '이슈 만들기' : '이슈 바꾸기'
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

  async function create(issues: Extract<IssueCall, { name: 'create_issues' }>['args']['issues']) {
    const drafts: Parameters<typeof createIssue>[3][] = []
    for (const { title, description, priority, dueDate, state, labels } of issues)
      drafts.push({
        title: clean(title),
        descriptionMd: description && clean(description),
        priority,
        dueDate,
        stateId: state && stateId(state),
        labelIds: labels && (await labelIds(labels, true))
      })
    const rows = await ctx.db.transaction(async (tx) => {
      const made = []
      for (const draft of drafts) made.push(await createIssue(tx, a, p, draft))
      return made
    })
    for (const row of rows) await changed(ctx, a, row)
    undoable({
      what: '이슈',
      ids: rows.map((row) => row.id),
      verb: '만들었어요',
      async back() {
        for (const row of rows) await trashIssue(ctx, a, p, row.id)
      }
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
    const patch: Partial<Detailed> = {}
    if (wish.title) patch.title = clean(wish.title)
    if (wish.priority) patch.priority = wish.priority
    if (wish.dueDate !== undefined) {
      if (wish.dueDate && row.startDate && wish.dueDate < row.startDate)
        refuse('The deadline would be before its start, ' + row.startDate + '.')
      patch.dueDate = wish.dueDate
    }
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
    if (wish.assignees) {
      const members = await ctx.db.rows<{ id: string; name: string }>(
        sql`SELECT u.id,u.name FROM users u JOIN workspace_members w ON w.user_id=u.id
          WHERE w.workspace_id=${a.workspaceId} ORDER BY u.name,u.id`
      )
      patch.assigneeIds = wish.assignees.map((name) =>
        name === 'me'
          ? a.user.id
          : (members.find((m) => same(m.name, name))?.id ??
            refuse('Members here: ' + members.map((m) => m.name).join(', ')))
      )
    }
    for (const field of Object.keys(patch) as (keyof Detailed)[])
      if (JSON.stringify(patch[field]) === JSON.stringify(row[field])) delete patch[field]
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
      try {
        const row =
          (await resolveIssue(ctx, a, p, wish.key, source, true)) ??
          refuse('There is no such issue here.')
        key = row.issueKey
        if (row.archivedAt) refuse('It is archived. Nothing about it changes.')
        const comment = wish.comment && clean(wish.comment)
        const patch = await patchFor(row, wish)
        const fields = Object.keys(patch) as (keyof Detailed)[]
        for (const id of newLabels.splice(0))
          backs.push(async () => {
            await ctx.db.rows(sql`DELETE FROM labels WHERE id=${id} AND project_id=${p}
              AND NOT EXISTS (SELECT 1 FROM issue_labels WHERE label_id=${id})`)
            await catalogChanged(ctx, a, p)
          })
        const known = await mine.look(row.id)
        if (fields.length) {
          const saved = await editIssue(ctx, a, row.id, patch, row)
          const former = Object.fromEntries(fields.map((field) => [field, row[field]]))
          backs.push(() => editIssue(ctx, a, row.id, former, saved))
        }
        if (comment) {
          const { id } = await addComment(ctx, a, row.id, comment, 'aibo')
          backs.push(async () => {
            await ctx.db.rows(sql`DELETE FROM issue_comments WHERE id=${id} AND issue_id=${row.id}`)
            await changed(ctx, a, row)
          })
        }
        if (wish.remove) {
          const { trashId } = await trashIssue(ctx, a, p, row.id)
          removed++
          backs.push(() => restoreTrash(ctx, a, p, trashId))
        } else links.push(issueLink(row, (await issueTitle(ctx.db, p, row.id))?.title))
        if (known) await (wish.remove ? mine.drop(row.id) : mine.leave(row.id))
        const did = [
          ...fields.map((field) => (field === 'descriptionMd' ? 'description' : field)),
          ...(comment ? ['comment'] : []),
          ...(wish.remove ? ['removed'] : [])
        ]
        done.push(did.length ? { key, changed: did } : { key, same: true })
      } catch (error) {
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
      what: '이슈',
      ids: touched.map((d) => d.key),
      verb: removed === touched.length ? '지웠어요' : '바꿨어요',
      async back() {
        let failed: unknown
        for (const back of backs.reverse()) await back().catch((error) => (failed = error))
        if (failed) throw failed
      }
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
    if (!(error instanceof Refused)) throw error
    return { observation: { status: 'refused', message: error.message }, links: [] }
  }
}
