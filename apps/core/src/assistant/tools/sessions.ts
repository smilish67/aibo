import { word } from '@aibo/words'
import { sessionTools as sessions, useSessions, type SessionCall } from '../session-tools.ts'
import { tool, type Shared, type Tools } from './tool.ts'

const doing: Record<keyof typeof sessions, string> = {
  start_session: word('Handing it to a session'),
  look_at_session: word('Looking at the session'),
  tell_session: word('Telling the session'),
  bring_in: word('Bringing in the work'),
  end_session: word('Ending the session')
}
/** Agents of their own, for work that takes long. */
export const sessionTools = ({ ctx }: Shared): Tools =>
  Object.fromEntries(
    Object.entries(sessions).map(([name, { description, args }]) => [
      name,
      tool({
        description,
        args,
        needs: 'project',
        with: 'pc',
        ...(name === 'start_session' ? { roles: ['make', 'alone'] } : {}),
        doing: doing[name as keyof typeof sessions],
        about: (args) => (args as { title?: string }).title,
        run: (run, args) => useSessions(ctx, run, { name, args } as SessionCall)
      })
    ])
  )
