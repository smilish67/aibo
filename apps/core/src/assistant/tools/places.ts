import { z } from 'zod'
import { Color, Label } from '@aibo/protocol'
import { word } from '@aibo/words'
import { refused, tool, type Shared } from './tool.ts'

export const placeTools = (_shared: Shared) => ({
  set_up: tool({
    doing: word('Setting it up'),
    about: ({ things }) => things.map((thing) => thing.rename ?? thing.name).join(', '),
    description:
      'Make, rename, change or remove what a project is made of: projects, work areas, channels, cycles, modules, labels. Issues go into cycles and modules with write_issues. The user can take it back, so do not ask first.',
    args: z.strictObject({
      things: z
        .array(
          z.strictObject({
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
        )
        .min(1)
        .max(20)
    }),
    run: async () => refused('Not built yet.')
  })
})
