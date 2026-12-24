import { z } from 'zod'
import { word } from '@aibo/words'
import { besides } from '../turn.ts'
import { refused, tool, type Shared } from './tool.ts'

export const undoTools = ({ undo }: Shared) => ({
  take_back: tool({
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
      return taken
        ? {
            status: 'result',
            message: taken.left
              ? 'Not everything. Part of it was changed again since.'
              : 'It is as it was before.',
            data: { was: taken.text }
          }
        : refused('Nothing like that to take back.', undo.list(a, besides(input)))
    }
  })
})
