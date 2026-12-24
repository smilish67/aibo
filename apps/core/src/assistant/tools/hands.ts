import { handTools as hands, type HandCall } from '../hands.ts'
import { refused, tool, type Shared, type Tools } from './tool.ts'

/** Web pages and other programs. What they can do is described where it is done. */
export const handTools = (_shared: Shared): Tools =>
  Object.fromEntries(
    Object.entries(hands).map(([name, { description, args }]) => [
      name,
      tool({
        description,
        args,
        with: name === 'look_at_app' || name === 'use_app' ? 'programs' : 'pages',
        roles: ['make', 'alone'],
        ...(name === 'hand_over' ? { facing: 'screen' as const } : {}),
        run: async (run, args) =>
          run.hand?.use({ name, args } as HandCall) ?? refused('Only in the PC app.')
      })
    ])
  )
