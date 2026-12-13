// Electron substitutes this at build time. The unbundled CLI and its Node children
// receive the same identity from their launcher before loading profile modules.
declare const AIBO_WORKSPACE: boolean

export const IS_AIBO_WORKSPACE =
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- unbundled CLI code has no Vite define.
  typeof AIBO_WORKSPACE !== 'undefined'
    ? AIBO_WORKSPACE
    : typeof process !== 'undefined' && process.env?.AIBO_WORKSPACE_LAUNCH === '1'

export const PROFILE_DIRECTORY = IS_AIBO_WORKSPACE ? 'AiboWorkspace' : 'orca'
export const DEV_PROFILE_DIRECTORY = IS_AIBO_WORKSPACE ? 'AiboWorkspace-dev' : 'orca-dev'
export const CONFIG_DIRECTORY = IS_AIBO_WORKSPACE ? '.aibo-workspace' : '.orca'
export const PROJECT_DIRECTORY = IS_AIBO_WORKSPACE ? 'aibo' : 'orca'
export const APPLICATION_ID = IS_AIBO_WORKSPACE
  ? 'io.github.smilish67.aibo.workspace'
  : 'com.stablyai.orca'
