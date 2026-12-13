import {
  IS_AIBO_WORKSPACE,
  PROJECT_DIRECTORY
} from '../../../../shared/app-lifecycle/identity/aibo-workspace'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInitialFolderWorkspaceState } from '../../../../shared/folder-workspaces/initial-folder-workspace-state'
import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import { createLocalProjectRecord } from '../../../workspaces/catalog/local-project-record'

export function createInitialHomeWorkspaceState(state: PersistedState): PersistedState {
  const path = IS_AIBO_WORKSPACE ? join(homedir(), PROJECT_DIRECTORY) : homedir()
  const home = createLocalProjectRecord({
    path,
    kind: 'folder',
    displayName: IS_AIBO_WORKSPACE ? 'Aibo' : '~'
  })
  return createInitialFolderWorkspaceState(
    state,
    home,
    IS_AIBO_WORKSPACE ? { mintId: randomUUID, mintLeafId: randomUUID, now: Date.now } : undefined
  )
}

// Resolve this before constructing the synchronous Store, including when the user
// adds another profile later in the same desktop session.
export async function prepareInitialHomeDirectory(): Promise<void> {
  if (IS_AIBO_WORKSPACE) {
    await mkdir(join(homedir(), PROJECT_DIRECTORY), { recursive: true, mode: 0o700 })
  }
}
