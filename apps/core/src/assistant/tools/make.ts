import { z } from 'zod'
import { Label } from '@aibo/protocol'
import { kinds } from '../makings.ts'
import { refused, tool, type Place, type Tools } from './tool.ts'

// What takes longer than a moment is made beside the talk (makings.ts). These are the hands for it of
// the one who talks. Their words were measured with a real model, see docs/agentic-space.md: with
// others it falls silent before it begins, or says twice that it does.

const yourself = refused('You are the one who makes it.')

/** A server draws no views (desk/views.ts), and the agent there has no web and no folder. */
const onServer = (kind: (typeof kinds)[number]) => !['view', 'research', 'code'].includes(kind)

export const makeTools = ({ pc }: Place): Tools => ({
  make: tool({
    always: true,
    needs: 'project',
    roles: ['talk'],
    description:
      'Begins something that takes longer than a moment. It returns at once. Another you, who heard all of this and has every tool, works out how and makes it, while you go on talking. The user sees its place on the canvas right away.',
    args: z.strictObject({
      title: Label.describe('A name for it, two to five words in the language of the app.'),
      kind: z
        .enum(pc ? kinds : kinds.filter(onServer))
        .describe(
          'What it becomes.' +
            (pc
              ? ' view: a screen or form of its own on the canvas, for whoever works in this app. code: what runs outside of it.'
              : '')
        )
    }),
    run: async (run, args, id) => run.input.makings?.begin(run, args, id) ?? yourself
  }),
  tell: tool({
    always: true,
    roles: ['talk'],
    description:
      'Hands on what the user has just said about something that is being made, or was made a moment ago.',
    args: z.strictObject({ title: Label }),
    run: async (run, { title }, id) => run.input.makings?.tell(run, title, id) ?? yourself
  }),
  stop: tool({
    always: true,
    roles: ['talk'],
    description: 'Stops something that is being made, or all of it, when the user no longer wants it.',
    args: z.strictObject({
      title: Label.optional().describe('Only this one. Without it everything stops.')
    }),
    run: async (run, { title }) => run.input.makings?.stop(title) ?? yourself
  })
})
