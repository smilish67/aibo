import { z } from 'zod'
import { word } from '@aibo/words'
import { refused, tool, type Shared } from './tool.ts'

/** What lies in the person's own Google account. Each kind asks them the first time. */
export const dayTools = (_shared: Shared) => ({
  read_calendar: tool({
    doing: word('Looking at the calendar'),
    description:
      'The appointments of the user from their Google calendar. When they ask about their day, or a plan has to fit around it.',
    args: z.strictObject({
      when: z
        .enum(['today', 'tomorrow', 'this_week', 'next_week', 'next'])
        .describe('next: the next one')
    }),
    run: async () => refused('Not built yet.')
  }),
  recent_drive_files: tool({
    doing: word('Looking at Google Drive'),
    description: 'Names of the latest files in the Google Drive of the user.',
    args: z.strictObject({}),
    run: async () => refused('Not built yet.')
  })
})
