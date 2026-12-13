// @protected-copy scope=file
import { app, dialog, type BrowserWindow } from 'electron'
import type { BrainResult } from '../../shared/aibo/brain-actions'
import { parseBrainRequest } from '../../shared/aibo/brain-actions'
import { translateMain } from '../i18n/main-i18n'
import { readActiveOrcaProfileId } from '../orca-profiles/profile-index-store'
import {
  canConfirmInWindow,
  confirmPluginAction
} from '../plugins/consent/plugin-action-confirmation'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { manageBrains } from './brain-registration'

async function choose(owner: BrowserWindow, proposal: boolean) {
  const options: Electron.OpenDialogOptions = {
    title: proposal
      ? translateMain('aibo.brain_pick_proposal', 'Choose a .aibo-brain.json proposal')
      : translateMain('aibo.brain_pick_executable', 'Choose the installed ACP program'),
    properties: ['openFile', 'showHiddenFiles', 'noResolveAliases'],
    filters: proposal
      ? [{ name: 'Aibo', extensions: ['json'] }]
      : process.platform === 'win32'
        ? [{ name: 'ACP', extensions: ['exe'] }]
        : []
  }
  const result = await dialog.showOpenDialog(owner, options)
  return !result.canceled && result.filePaths.length === 1 ? result.filePaths[0] : undefined
}

export async function brainDialog(
  owner: BrowserWindow,
  value: unknown,
  signal: AbortSignal,
  trusted: () => boolean
): Promise<BrainResult> {
  const request = parseBrainRequest(value)
  if (!request) {
    return { status: 'unavailable' }
  }
  function blocked(): BrainResult | undefined {
    if (signal.aborted || !trusted() || owner.isDestroyed()) {
      return { status: 'unavailable' }
    }
    if (isBackgroundLaunch() || !canConfirmInWindow(owner)) {
      return { status: 'background' }
    }
    return undefined
  }
  const refusal = blocked()
  if (refusal) {
    return refusal
  }
  function active() {
    return !blocked()
  }
  const response = await manageBrains(request, {
    signal,
    home: () => app.getPath('home'),
    current: async () => (await readActiveOrcaProfileId()) === request.profileId && active(),
    pick: async (kind) => (active() ? choose(owner, kind === 'proposal') : undefined),
    confirm: async ({ proposal, replaces }, exe) => {
      if (!active()) {
        return false
      }
      const result = await confirmPluginAction(
        owner,
        {
          message: translateMain(
            'aibo.brain_start_confirm',
            'Run this program to check ACP compatibility?'
          ),
          detail: [
            translateMain(
              'aibo.brain_run_scope',
              'Only continue if you trust this program. It runs with your operating system permissions and can read files or access the network. Aibo sends only an ACP initialization request during this check.'
            ),
            replaces &&
              translateMain(
                'aibo.brain_replace_confirm',
                'This replaces an existing registration. Previous connections will not transfer.'
              ),
            translateMain(
              'aibo.brain_unverified',
              'Name and ID supplied by the proposal, publisher unverified'
            ),
            `${proposal.name} · ${proposal.id}`,
            exe.path,
            `SHA-256 · ${exe.sha256}`
          ]
            .filter(Boolean)
            .join('\n\n'),
          confirmLabel: translateMain('aibo.brain_start_action', 'Check and register')
        },
        signal
      )
      return result.answer === 'allowed'
    },
    inspect: async ({ name, id }, { path, sha256 }) => {
      if (!active() || !owner.isFocused()) {
        return false
      }
      await dialog.showMessageBox(owner, {
        type: 'info',
        message: translateMain('aibo.brain_approval_details', 'Approved program details'),
        detail: [
          [name, id].join(' · '),
          translateMain(
            'aibo.brain_approval_snapshot',
            'This path and SHA-256 were saved at approval. Aibo does not recheck the file here.'
          ),
          path,
          ['SHA-256', sha256].join(' · ')
        ].join('\n\n'),
        buttons: [translateMain('aibo.brain_approval_close', 'Close')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        signal
      })
      return active()
    },
    remove: async ({ name, id }) => {
      if (!active()) {
        return false
      }
      const result = await confirmPluginAction(
        owner,
        {
          message: translateMain('aibo.brain_remove_confirm', 'Revoke this program’s approval?'),
          detail: [
            `${name} · ${id}`,
            translateMain(
              'aibo.brain_remove_scope',
              'The program and existing chats stay on your computer.'
            )
          ].join('\n\n'),
          confirmLabel: translateMain('aibo.brain_remove', 'Revoke approval')
        },
        signal
      )
      return result.answer === 'allowed'
    }
  })
  return request.action === 'list' || request.action === 'discover'
    ? (blocked() ?? response)
    : response
}
