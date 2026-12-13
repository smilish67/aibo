import { stampRuntimeSourceEnv } from '../../remote-runtime/host-catalog/runtime-source-env'

// A launch from an Orca terminal inherits that app's discovery paths. Never
// pass them through to this app's CLI, recovery, or runtime bootstrap.
export function prepareAiboLaunch(env: NodeJS.ProcessEnv): void {
  if (env.AIBO_WORKSPACE_LAUNCH !== '1') {
    if (env.ORCA_DEV_USER_DATA_PATH === env.ORCA_USER_DATA_PATH) {
      delete env.ORCA_DEV_USER_DATA_PATH
    }
    delete env.ORCA_USER_DATA_PATH
    delete env.ORCA_CLI_BIN_DIR
    delete env.ORCA_APP_EXECUTABLE
    delete env.ORCA_APP_EXECUTABLE_NEEDS_APP_ROOT
    stampRuntimeSourceEnv(env, null)
  }
  env.AIBO_WORKSPACE_LAUNCH = '1'
  env.ORCA_TELEMETRY_DISABLED = '1'
}
