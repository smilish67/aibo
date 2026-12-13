import { CONFIG_DIRECTORY } from '../../../../shared/app-lifecycle/identity/aibo-workspace'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Parallel Orca instances must share one user-wide script path.
export function getSharedManagedScriptPath(scriptFileName: string): string {
  return join(homedir(), CONFIG_DIRECTORY, 'agent-hooks', scriptFileName)
}
