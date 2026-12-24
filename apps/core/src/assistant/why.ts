import { locale, tr } from '@aibo/words'
import { UsageLimit } from '../agents/way.ts'
import { localDay, timeZone } from '../apps/clock.ts'
import { embedded } from '../desktop/host.ts'
import type { Answer } from './answer.ts'

/** A moment as one would say it: the time, and the day unless it is today. */
const moment = (at: Date) =>
  new Intl.DateTimeFormat(locale(), {
    timeZone: timeZone(),
    hour: 'numeric',
    minute: '2-digit',
    ...(localDay(at) === localDay(new Date()) ? {} : { month: 'long', day: 'numeric' })
  }).format(at)

/**
 * `choose` is whether the person can take another model, which on a server they cannot. `alone` is
 * whether it was done at a set time. Then nobody said anything that could be said again.
 */
function reason(error: unknown, choose: boolean, alone: boolean) {
  if (error instanceof UsageLimit) {
    if (!choose) return tr('The usage limit of my model is reached for now. Please try again later.')
    return error.until
      ? tr(
          'The usage limit of my model is reached until {when}. Another model can take over meanwhile.',
          { when: moment(error.until) }
        )
      : tr(
          'The usage limit of my model is reached for now. Wait until it is free again, or choose another model.'
        )
  }
  switch (error instanceof Error && error.message) {
    case 'login_required':
      return choose
        ? tr("I can't work until you log in to my agent. The settings say how.")
        : tr('The login of my model has run out. Please tell whoever runs the server.')
    case 'missing_tool':
      return tr("The agent I work with isn't on this PC any more. Please choose another one.")
    case 'unsupported_model':
      return choose
        ? tr("The chosen model isn't available now. Please choose another one.")
        : tr("The model of this server isn't available. Please tell whoever runs the server.")
    case 'agent_timeout':
      return alone
        ? tr('There was no answer for too long, so I stopped.')
        : tr("There was no answer for too long, so I stopped. Say it again and I'll carry on.")
    case 'agent_unguarded':
      return tr("The safeguard that checks commands before they run isn't working, so I stopped.")
    case 'agent_refused':
      return tr('My model declined to go on with this, so I stopped.')
    case 'too_many_steps':
      return tr(
        'This took more steps than I may take at once, so I stopped. Give me a smaller part of it.'
      )
    default:
      return alone
        ? tr('The connection was lost, so I stopped here.')
        : tr("The connection was lost, so I stopped here. Say it again and I'll connect anew.")
  }
}
const settings = (label: string) => ({ kind: 'settings' as const, page: 'brain' as const, label })

/** What the person hears when no model is connected, so that nothing is tried. */
export function noModel(): Answer {
  if (!embedded())
    return { text: tr('No model is connected. Whoever runs the server has to connect one.') }
  return {
    text: tr("I can't answer yet, because no agent is connected. Please connect one first."),
    links: [settings(tr('Connect an agent'))]
  }
}
/** Where the person can do something about it. */
function wayOut(error: unknown) {
  if (error instanceof UsageLimit) return [settings(tr('Choose a model'))]
  switch (error instanceof Error && error.message) {
    case 'login_required':
      return [settings(tr('See how to log in'))]
    case 'missing_tool':
      return [settings(tr('Choose an agent'))]
    case 'unsupported_model':
      return [settings(tr('Choose a model'))]
  }
}

/** What the person hears when a request came to nothing, and where they can do something about it. */
export function whyNot(error: unknown, alone = false): Answer {
  const choose = embedded()
  const links = choose ? wayOut(error) : undefined
  return { text: reason(error, choose, alone), ...(links ? { links } : {}) }
}
