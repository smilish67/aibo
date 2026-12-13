// @protected-copy scope=file
import type { BrowserWindow } from 'electron'
import { parseBrainAsk, type BrainAnswer } from '../../shared/aibo/brain-ask'
import { translateMain } from '../i18n/main-i18n'
import { readActiveOrcaProfileId } from '../orca-profiles/profile-index-store'
import {
  canConfirmInWindow,
  confirmPluginAction
} from '../plugins/consent/plugin-action-confirmation'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { askApprovedBrain } from './brain-delivery'

export function createBrainAsks(owner: BrowserWindow) {
  const active = new Map<string, AbortController>()
  function cancel(id: unknown) {
    if (typeof id === 'string') {
      active.get(id)?.abort()
    }
  }

  async function ask(
    value: unknown,
    parent: AbortSignal,
    trusted: () => boolean
  ): Promise<BrainAnswer> {
    const request = parseBrainAsk(value)
    if (!request || parent.aborted || !trusted()) {
      return { status: 'unavailable' }
    }
    if (isBackgroundLaunch() || !canConfirmInWindow(owner)) {
      return { status: 'background' }
    }
    const { requestId, profileId, name, prompt } = request
    if (active.size >= 4 || active.has(requestId)) {
      return { status: 'busy' }
    }
    const controller = new AbortController()
    const signal = AbortSignal.any([parent, controller.signal])
    const canReceive = async () =>
      (await readActiveOrcaProfileId()) === profileId && !signal.aborted && trusted()
    const current = async () =>
      (await canReceive()) && !isBackgroundLaunch() && canConfirmInWindow(owner)
    active.set(requestId, controller)
    try {
      return await askApprovedBrain(request, {
        signal,
        current,
        canReceive,
        confirm: async (entry, exe) => {
          if (!(await current())) {
            return false
          }
          const result = await confirmPluginAction(
            owner,
            {
              message: translateMain(
                'aibo.external_confirm',
                'Run this program and send the reviewed text?'
              ),
              detail: [
                translateMain(
                  'aibo.external_permission',
                  'This program runs with your account permissions and can access files and the network. Only continue if you trust it.'
                ),
                [entry.name, entry.id].join(' · '),
                exe.path,
                ['SHA-256', exe.sha256].join(' · '),
                [name, translateMain('aibo.external_size', 'Text length'), prompt.length].join(
                  ' · '
                ),
                prompt.length > 320 ? prompt.slice(0, 320).toWellFormed().concat('…') : prompt
              ].join('\n\n'),
              confirmLabel: translateMain('aibo.external_allow', 'Run and send once')
            },
            signal
          )
          return result.answer === 'allowed'
        }
      })
    } finally {
      active.delete(requestId)
    }
  }
  return { ask, cancel }
}
