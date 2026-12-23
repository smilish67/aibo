import { locale, tr } from '@aibo/words'
import { UsageLimit } from '../agents/session.ts'
import { localDay, timeZone } from '../apps/clock.ts'
import type { Answer } from './grounding.ts'

/** A moment as one would say it: the time, and the day unless it is today. */
const moment = (at: Date) =>
  new Intl.DateTimeFormat(locale(), {
    timeZone: timeZone(),
    hour: 'numeric',
    minute: '2-digit',
    ...(localDay(at) === localDay(new Date()) ? {} : { month: 'long', day: 'numeric' })
  }).format(at)

function reason(error: unknown) {
  if (error instanceof UsageLimit)
    return error.until
      ? tr(
          'The usage limit of my model is reached until {when}. Another model can take over meanwhile.',
          { when: moment(error.until) }
        )
      : tr(
          'The usage limit of my model is reached for now. Wait until it is free again, or choose another model.'
        )
  switch (error instanceof Error && error.message) {
    case 'login_required':
      return tr('The login of my model has run out. The settings say how to log in again.')
    case 'unsupported_model':
      return tr("The chosen model isn't available now. Please choose another one.")
    case 'agent_timeout':
      return tr("There was no answer for too long, so I stopped. Say it again and I'll carry on.")
    case 'agent_unguarded':
      return tr("The safeguard that checks commands before they run isn't working, so I stopped.")
    case 'agent_refused':
      return tr('My model declined to go on with this, so I stopped.')
    default:
      return tr("The connection was lost, so I stopped here. Say it again and I'll connect anew.")
  }
}
/** What the person hears when a request came to nothing, and where they can do something about it. */
export function whyNot(error: unknown): Answer {
  const theirs =
    error instanceof UsageLimit ||
    (error instanceof Error && ['login_required', 'unsupported_model'].includes(error.message))
  return {
    text: reason(error),
    ...(theirs ? { links: [{ kind: 'settings', page: 'brain', label: tr('Choose a model') }] } : {})
  }
}
