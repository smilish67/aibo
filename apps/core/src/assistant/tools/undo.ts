import { z } from 'zod'
import { word } from '@aibo/words'
import { hindered } from '../session-tools.ts'
import { besides } from '../turn.ts'
import { refused, tool, type Shared } from './tool.ts'

export const undoTools = ({ undo }: Shared) => ({
  take_back: tool({
    roles: ['talk', 'alone'],
    always: true,
    facing: 'person',
    doing: word('Taking it back'),
    description:
      'Undo what you changed for the user: issues, cards, documents and views, everything of one request at once. When they want it back as it was.',
    args: z.strictObject({
      n: z
        .number()
        .int()
        .optional()
        .describe('From can_be_undone. Leave it out for what you did just now')
    }),
    async run({ a, input }, { n }) {
      const taken = await undo.take(a, besides(input), n)
      if (!taken) return refused('Nothing like that to take back.', undo.list(a, besides(input)))
      const { text, left, why } = taken
      if (why && !text) return hindered(why, 'out')
      return {
        status: 'result',
        message: why
          ? 'Not everything. ' + hindered(why, 'out').message
          : left
            ? 'Not everything. Part of it was changed again since.'
            : 'It is as it was before.',
        data: { was: text, ...(why?.files.length && { files: why.files }) }
      }
    }
  })
})
