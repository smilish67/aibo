import { z } from 'zod'
import { Label } from '@aibo/protocol'
import { word } from '@aibo/words'
import { refused, tool, type Shared } from './tool.ts'

const text = z.string().trim().min(1).max(60000)

export const documentTools = (_shared: Shared) => ({
  write_document: tool({
    always: true,
    needs: 'project',
    doing: word('Writing a document'),
    about: ({ title }) => title,
    description:
      'Write a new document. It unfolds on the canvas in front of the user, who can go on writing in it. Only for something that has no document yet.',
    args: z.strictObject({ title: Label, text: text.describe('Markdown, without the title') }),
    run: async () => refused('Not built yet.')
  }),
  edit_document: tool({
    always: true,
    needs: 'project',
    doing: word('Changing the document'),
    about: ({ document }) => document,
    description:
      'Change a document that is there, after reading it. Give changes for what is different, several at once, and add for what comes at the end. What you do not name stays as it is, also what the user wrote.',
    args: z.strictObject({
      document: z.string().trim().min(1).max(300).describe('Title or id'),
      changes: z
        .array(z.strictObject({ old: z.string().min(1).max(16000), new: z.string().max(16000) }))
        .max(30)
        .optional()
        .describe('Each old text stands there exactly once, letter for letter as you read it'),
      add: text.optional(),
      title: Label.optional().describe('Another title'),
      text: text.optional().describe('Everything anew. Only when nearly nothing stays')
    }),
    run: async () => refused('Not built yet.')
  })
})
