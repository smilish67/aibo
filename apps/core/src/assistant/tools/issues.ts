import { z } from 'zod'
import { Id, Label } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { fileBy, filesNamed } from '../app-files.ts'
import { writeIssues } from '../issue-tools.ts'
import { listed } from '../project-tools.ts'
import type { Running } from '../turn.ts'
import { barred } from './talk.ts'
import { made, reveal, tool, type Shared } from './tool.ts'

const names = (what: string) => z.array(z.string().trim().min(1).max(2048)).max(24).describe(what)
const issue = z.strictObject({
  key: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .optional()
    .describe('Of the one to change, such as DR-3. Without it a new one is made'),
  title: Label.optional().describe('A new one needs it'),
  description: z
    .string()
    .trim()
    .max(20000)
    .optional()
    .describe('The whole text, Markdown. Steps to tick are lines of - [ ]'),
  changes: z
    .array(z.strictObject({ old: z.string().min(1).max(8000), new: z.string().max(12000) }))
    .max(20)
    .optional()
    .describe('Parts of the description, each old text letter for letter: to tick a box, add a line'),
  state: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .describe(
      'Name of a state, or backlog, unstarted, started, check, completed, cancelled. What you have finished goes to check: the user looks at it and closes it. completed only when they say that it is'
    ),
  priority: z.enum(['urgent', 'high', 'medium', 'low', 'none']).optional(),
  assignees: names('All who do it from now on. me is the user').optional(),
  start: z.iso.date().nullable().optional(),
  due: z.iso.date().nullable().optional(),
  parent: z
    .string()
    .trim()
    .max(40)
    .nullable()
    .optional()
    .describe('Key of the issue it is a part of, or #1 for the first issue of this call'),
  labels: names('Added to those it has. A minus in front takes one off: -bug').optional(),
  related: names('Keys, with a minus to take one off').optional(),
  links: names('Web addresses, with a minus to take one off').optional(),
  files: names('Names, ids or paths as in read, with a minus to take one off').optional(),
  cycle: Label.nullable().optional(),
  module: Label.nullable().optional(),
  comment: z.string().trim().min(1).max(8000).optional().describe('Markdown'),
  message: Id.optional().describe('New one: id of the channel message it comes from. They are linked'),
  archive: z.boolean().optional().describe('Out of the lists but kept. false brings it back'),
  bin: z.boolean().optional().describe('Into the bin, or false to take it out again')
})
export type IssueWish = z.output<typeof issue>

/** A file by its id, path or card, or by its name when only one is called that. */
async function fileCalled({ ctx }: Shared, run: Running, ref: string) {
  const { a, p } = run
  const byRef = await fileBy(ctx, a, p, run.folder, ref)
  const named = byRef
    ? []
    : (await filesNamed(ctx, a, p, ref)).filter((f) => f.file.name.toLowerCase() === ref.toLowerCase())
  const found = byRef ?? (named.length === 1 ? named[0].file : undefined)
  return found && (await barred(run.input, found)) ? undefined : found
}

export const issueTools = (shared: Shared) => ({
  write_issues: tool({
    always: true,
    needs: 'project',
    doing: word('Change issue'),
    about: ({ issues }) => issues.map((one) => one.key ?? one.title).join(', '),
    shows: {
      // A date, a state or the name of a list that is there says nothing somebody would keep to
      // themselves.
      async words({ issues }, { p }) {
        const there = await listed(shared.ctx.db, p)
        return issues.flatMap(
          ({ title, description, changes = [], comment, links = [], labels = [], cycle, module }) => [
            title,
            description,
            ...changes.map((change) => change.new),
            comment,
            ...links.filter((link) => !link.startsWith('-')),
            ...[...labels.filter((label) => !label.startsWith('-')), cycle, module].filter(
              (name) => name && !there(name)
            )
          ]
        )
      },
      files: (run, { issues }) =>
        Promise.all(
          issues
            .flatMap(({ files = [] }) => files.filter((ref) => !ref.startsWith('-')))
            .map((ref) => fileCalled(shared, run, ref))
        )
    },
    description:
      'Make and change issues, any number at once, any mix of fields. Nothing is lost and the user can take all of it back, so do not ask first. Give only what should be different. New names of labels, cycles and modules make new ones. What you say about an issue is what this gives back.',
    args: z.strictObject({ issues: z.array(issue).min(1).max(40) }),
    async run(run, { issues }) {
      const {
        observation,
        made: added,
        changed
      } = await writeIssues(shared.ctx, run.a, run.p, issues, {
        undoable: run.undoable,
        file: (ref) => fileCalled(shared, run, ref)
      })
      if (added.length) {
        made(run, added)
        const list = { kind: 'section' as const, section: 'issues' as const, label: tr('Issue') }
        reveal(run, added.length === 1 ? added[0] : list, true)
      }
      if (changed.length) {
        run.met.push(...changed)
        run.touched.push(...changed)
        run.last = added.length + changed.length === 1 ? changed[0] : undefined
      }
      return observation
    }
  })
})
