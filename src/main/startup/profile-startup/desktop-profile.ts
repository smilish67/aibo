import { app } from 'electron'
import { join } from 'node:path'
import { prepareAiboLaunch } from '../../../shared/app-lifecycle/identity/aibo-launch'
import {
  IS_AIBO_WORKSPACE,
  PROFILE_DIRECTORY
} from '../../../shared/app-lifecycle/identity/aibo-workspace'

// Recovery, CLI redirects, Chromium and the singleton lock must all agree on
// the same profile. Electron's product name alone would select legacy Aibo.
export function prepareDesktopProfile(): void {
  if (IS_AIBO_WORKSPACE) {
    prepareAiboLaunch(process.env)
    // CLI serve can pin an explicit profile with --user-data-dir.
    if (!app.commandLine.hasSwitch('user-data-dir')) {
      app.setPath('userData', join(app.getPath('appData'), PROFILE_DIRECTORY))
    }
  }
}

export function bindDesktopSession(): void {
  if (IS_AIBO_WORKSPACE) {
    app.setPath('sessionData', app.getPath('userData'))
    process.env.ORCA_USER_DATA_PATH = app.getPath('userData')
  }
}
