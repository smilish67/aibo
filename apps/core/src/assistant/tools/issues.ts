import { z } from 'zod'
import { Id, Label } from '@aibo/protocol'
import { word } from '@aibo/words'
import { refused, tool, type Shared } from './tool.ts'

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
    .describe('Name of a state, or backlog, unstarted, started, completed, cancelled'),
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

export const issueTools = (_shared: Shared) => ({
  write_issues: tool({
    always: true,
    needs: 'project',
    doing: word('Change issue'),
    about: ({ issues }) => issues.map((one) => one.key ?? one.title).join(', '),
    description:
      'Make and change issues, any number at once, any mix of fields. Nothing is lost and the user can take all of it back, so do not ask first. Give only what should be different. New names of labels, cycles and modules make new ones. What you say about an issue is what this gives back.',
    args: z.strictObject({ issues: z.array(issue).min(1).max(40) }),
    run: async () => refused('Not built yet.')
  })
})
