import { translate } from '@/i18n/i18n'
import { ModelUnavailable, SessionProblem } from '../sessions/session-html'
import { readBrainModels } from './brain-catalog'

export async function requireBrainModel(
  scope: Pick<Parameters<typeof readBrainModels>[0], 'agent' | 'worktreeId' | 'host'>,
  model: string
): Promise<void> {
  const signal = AbortSignal.timeout(30_000)
  try {
    const listed = await readBrainModels({ ...scope, signal, refresh: true })
    if (!signal.aborted && listed.some((item) => item.id === model)) {
      return
    }
  } catch (cause) {
    if (cause instanceof SessionProblem) {
      throw cause
    }
  }
  throw new ModelUnavailable(
    translate(
      'aibo.brain_unavailable',
      'Not sent. Could not confirm {{model}}. Edit the colleague in Sessions or check the model again.',
      { model }
    )
  )
}
