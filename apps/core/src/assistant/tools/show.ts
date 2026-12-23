import { z } from 'zod'
import { word } from '@aibo/words'
import { refused, tool, type Shared } from './tool.ts'

/** The parts of the app a person can go to. */
export const places = [
  'canvas',
  'issues',
  'channels',
  'inbox',
  'search',
  'arcadia',
  'apps',
  'studio',
  'terminal',
  'settings',
  'voice_settings',
  'character_settings',
  'agent_settings'
] as const

export const showTools = (_shared: Shared) => ({
  open: tool({
    always: true,
    doing: word('Opening it'),
    about: ({ thing }) => (thing && URL.canParse(thing) ? new URL(thing).hostname : thing),
    description:
      'Put something in front of the user because they want to see it, never for your own reading. thing: named as in read, or a web address, a session, another project. place: a part of the app. Give one of the two.',
    args: z.strictObject({
      thing: z.string().trim().min(1).max(4096).optional(),
      place: z.enum(places).optional()
    }),
    run: async () => refused('Not built yet.')
  })
})
