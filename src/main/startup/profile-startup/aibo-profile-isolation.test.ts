import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { prepareAiboLaunch } from '../../../shared/app-lifecycle/identity/aibo-launch'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('a CLI entered from Orca discards inherited discovery and uses Aibo-only profile and credential roots', async () => {
  const env: NodeJS.ProcessEnv = {
    ORCA_USER_DATA_PATH: '/parent/orca-dev',
    ORCA_DEV_USER_DATA_PATH: '/parent/orca-dev',
    ORCA_RUNTIME_SOURCE_ID: 'parent',
    ORCA_RUNTIME_SOURCE_INCARNATION: 'original',
    ORCA_RUNTIME_SOURCE_PROFILE_PATH: '/parent/orca-dev',
    ORCA_APP_EXECUTABLE: '/parent/Orca.exe'
  }
  prepareAiboLaunch(env)
  expect(env.ORCA_USER_DATA_PATH).toBeUndefined()
  expect(env.ORCA_DEV_USER_DATA_PATH).toBeUndefined()
  expect(env.ORCA_RUNTIME_SOURCE_ID).toBeUndefined()
  expect(env.ORCA_APP_EXECUTABLE).toBeUndefined()

  vi.stubEnv('AIBO_WORKSPACE_LAUNCH', env.AIBO_WORKSPACE_LAUNCH)
  vi.stubEnv('ORCA_USER_DATA_PATH', undefined)
  vi.stubEnv('APPDATA', '/roaming')
  vi.stubEnv('XDG_CONFIG_HOME', '/xdg')
  vi.resetModules()
  const { getDefaultUserDataPath } = await import('../../../cli/runtime/profile/metadata')
  const { getUserKeybindingsPath } = await import('../../keybindings/keybinding-file')
  const { getDefaultWorkspaceDir } = await import('../../../shared/orca-profiles/constants')
  expect(getDefaultUserDataPath('win32', '/home')).toBe(join('/roaming', 'AiboWorkspace'))
  expect(getDefaultUserDataPath('linux', '/home')).toBe(join('/xdg', 'AiboWorkspace'))
  expect(getDefaultUserDataPath('darwin', '/home')).toBe(
    join('/home', 'Library', 'Application Support', 'AiboWorkspace')
  )
  expect(getUserKeybindingsPath('/home')).toBe(join('/home', '.aibo-workspace', 'keybindings.json'))
  expect(getDefaultWorkspaceDir('C:\\Users\\Jane')).toBe('C:\\Users\\Jane\\aibo\\workspaces')
})

it('an Aibo terminal keeps the selected isolated profile when re-entering its CLI', () => {
  const env: NodeJS.ProcessEnv = {
    AIBO_WORKSPACE_LAUNCH: '1',
    ORCA_USER_DATA_PATH: '/disposable/profile',
    ORCA_RUNTIME_SOURCE_ID: 'aibo'
  }
  prepareAiboLaunch(env)
  expect(env.ORCA_USER_DATA_PATH).toBe('/disposable/profile')
  expect(env.ORCA_RUNTIME_SOURCE_ID).toBe('aibo')
})
