import { z } from 'zod'
import { word } from '@aibo/words'
import { refused, tool, type Shared } from './tool.ts'

// What the person can see in the app, Aibo sees the same way. Nothing here changes anything, not
// even what counts as read.

const priority = z.enum(['urgent', 'high', 'medium', 'low', 'none'])

export const lookTools = (_shared: Shared) => ({
  find: tool({
    always: true,
    doing: word('Looking around'),
    about: ({ words }) => words,
    description:
      'Find things in this project: issues by any filter, or whatever has some words in its title or text. One line each, the most pressing or latest first. What you were told about the project at the start you need not look for again.',
    args: z.strictObject({
      words: z.string().trim().min(1).max(200).optional(),
      what: z
        .enum(['issues', 'documents', 'views', 'messages', 'files', 'channels', 'projects'])
        .optional()
        .describe('Leave it out to search everything for the words'),
      state: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .optional()
        .describe(
          'Issues: name of a state, or backlog, unstarted, started, completed, cancelled, all. Without it all that are open'
        ),
      due: z
        .union([
          z.enum(['overdue', 'today', 'tomorrow', 'this_week', 'next_week', 'none']),
          z.iso.date()
        ])
        .optional(),
      assignee: z.string().trim().min(1).max(200).optional().describe('A name, me, or nobody'),
      priority: z.array(priority).min(1).max(5).optional(),
      label: z.string().trim().min(1).max(200).optional(),
      cycle: z.string().trim().min(1).max(200).optional(),
      module: z.string().trim().min(1).max(200).optional(),
      channel: z.string().trim().min(1).max(200).optional().describe('Only messages of this channel'),
      from: z.number().int().min(1).optional().describe('To go on in a long list, as it said')
    }),
    run: async () => refused('Not built yet.')
  }),
  read: tool({
    always: true,
    doing: word('Reading'),
    about: ({ things }) => things.join(', '),
    description:
      'Read up to 8 things of the app at once, each whole: an issue with its comments, files and sub-issues, a document, a view, a conversation, a file of any kind with pictures and PDF. Name each the way the user would: DR-3, #design, a title, a file name or path, an id. Or project (how it is set up), canvas (every card with id, place and size), screen (what the user looks at). Name everything you need in one call. Nobody notices that you read.',
    args: z.strictObject({
      things: z.array(z.string().trim().min(1).max(1000)).min(1).max(8),
      from: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .optional()
        .describe('With one long thing: where to go on, as the last answer said')
    }),
    run: async () => refused('Not built yet.')
  }),
  whats_new: tool({
    always: true,
    doing: word('Looking at what is new'),
    description:
      'The day at a glance, over all projects: what waits for a yes from the user, sessions, unread messages, issues that are due or in progress. For a greeting that asks what to do, for what is new, urgent or was missed. One call is enough. The calendar is not in it.',
    args: z.strictObject({}),
    run: async () => refused('Not built yet.')
  }),
  save_file: tool({
    needs: 'project',
    doing: word('Copying a file into the project'),
    about: ({ to }) => to,
    description:
      'Lay a copy of an uploaded or attached file into the project folder, to work on it with your own tools or because the user wants it there. Never writes over a file.',
    args: z.strictObject({
      file: z.string().trim().min(1).max(1000).describe('Its name or id, as in read'),
      to: z.string().trim().min(1).max(500).describe('Path inside the project folder, with the name')
    }),
    run: async () => refused('Not built yet.')
  })
})
