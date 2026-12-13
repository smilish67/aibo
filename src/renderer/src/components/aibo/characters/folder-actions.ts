import { preferredCategory } from './folder-rules'
import { matchesFolderReceipt } from './folder-receipt'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { workspaceIsProvenLocal } from '@/lib/workspace/ownership/recorded-workspace-owner'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { resolveWorktreeOperationRoute } from '@/lib/workspace/ownership/worktree-operation-route'
import { sameStructuredAgentSessionOwnerInputs } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import {
  folderBatchLimit,
  folderFileLimit,
  isFolderCategory,
  type ColleagueFolderInput,
  type ColleagueFolderKey,
  type ColleagueFolderResult,
  type FolderCategory
} from '../../../../../shared/aibo/colleague-folder'
import { isRuntimePathAbsolute } from '../../../../../shared/file-access/cross-platform-path'
import { workspaceKeyOfRow } from '../../../../../shared/workspace/identity/workspace-scope'
import {
  currentWorkspaceId,
  matchWorkspace,
  workspaceCatalog,
  type WorkspaceLink
} from '../area-catalog'
import { useNavigation, workspaceArea } from '../area-navigation'
import { matchesArea, useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { readCopy, type AreaFile } from '../files/file-library'
import { guideMember, guideWorkspaceMatches } from '../sessions/guide-routing'

export type FolderContext = { area: Area; person: Colleague; profileId: string }
export type FolderTarget = FolderContext & { workspace: WorkspaceLink }
export type FolderAction = ColleagueFolderInput['action']
export type FileCategories = ReadonlyMap<AreaFile, FolderCategory>
export type FolderPlan = {
  selected: AreaFile[]
  categories?: FileCategories
}

function validName(name: string): boolean {
  return (
    !!name.trim() &&
    name !== '.' &&
    name !== '..' &&
    name.isWellFormed() &&
    !/[/\\\p{Cc}]/u.test(name) &&
    !/^[a-z]:/i.test(name)
  )
}

function localWorkspace({ area, person, profileId }: FolderContext) {
  const app = useAppStore.getState()
  const data = useAreas.getState()
  const id = currentWorkspaceId(app)
  if (
    isWebClientLocation() ||
    !window.aiboWorkspace?.colleagueFolder ||
    !id ||
    (app.activeWorkspaceKey && app.activeWorkspaceKey !== workspaceKeyOfRow(id)) ||
    (app.activeWorktreeId && app.activeWorktreeId !== id) ||
    app.activePendingCreationId ||
    (app.activeWorkspaceExecutionHostId && app.activeWorkspaceExecutionHostId !== 'local') ||
    !app.workspaceSessionReady ||
    app.orcaProfileSwitching ||
    app.activeOrcaProfileId !== profileId ||
    data.profileId !== profileId ||
    !data.ready ||
    data.error ||
    data.conflict ||
    ![profileId, area.id, person.id].every((key) => key.length <= 128 && validName(key)) ||
    data.areas.filter((a) => a.id === area.id).length !== 1
  ) {
    return
  }
  // A selected host can mask conflicting catalog rows or a restored remote owner.
  const workspace = matchWorkspace(workspaceCatalog(app), id, null)
  const route = resolveWorktreeOperationRoute(app, id)
  if (
    workspace?.host !== 'local' ||
    !matchesArea(area, workspace) ||
    route?.executionHostId !== 'local' ||
    route.runtimeEnvironmentId !== null ||
    !workspaceIsProvenLocal(app, id) ||
    getResolvedExecutionHostIdForWorktree(app, id) !== 'local'
  ) {
    return
  }

  const tab = selectActiveTabForWorktree(app, id)
  if (tab && (tab.worktreeId !== id || (tab.executionHostId && tab.executionHostId !== 'local'))) {
    return
  }
  const current = workspaceArea(
    data.areas,
    workspace,
    tab?.contentType === 'aibo' ? tab.entityId : undefined,
    useNavigation.getState().selected[workspace.key]
  )
  if (
    current?.id === area.id &&
    current.instance === area.instance &&
    current.title === area.title &&
    current.files === area.files &&
    current.companionId === person.id &&
    guideMember(current, person)
  ) {
    return workspace
  }
  return undefined
}

export function folderTarget(context: FolderContext): FolderTarget | undefined {
  const workspace = localWorkspace(context)
  return workspace && { ...context, workspace }
}

export function currentFolder(target: FolderTarget): boolean {
  return guideWorkspaceMatches(localWorkspace(target), target.workspace)
}

export function watchFolder(target: FolderTarget, invalidate: () => void): () => void {
  const check = () => {
    if (!currentFolder(target)) {
      invalidate()
    }
  }
  // Observe switches synchronously, including away and back between React commits.
  const { id } = target.workspace
  const stopApp = useAppStore.subscribe((next, previous) => {
    if (
      next.activeOrcaProfileId !== previous.activeOrcaProfileId ||
      next.orcaProfileSwitching !== previous.orcaProfileSwitching ||
      next.workspaceSessionReady !== previous.workspaceSessionReady ||
      next.activeWorkspaceKey !== previous.activeWorkspaceKey ||
      next.activePendingCreationId !== previous.activePendingCreationId ||
      !sameStructuredAgentSessionOwnerInputs(next, previous) ||
      selectActiveTabForWorktree(next, id) !== selectActiveTabForWorktree(previous, id)
    ) {
      check()
    }
  })
  const stopArea = useAreas.subscribe(check)
  const stopNavigation = useNavigation.subscribe(check)
  check()
  return () => {
    stopApp()
    stopArea()
    stopNavigation()
  }
}

export function availableFiles(files: AreaFile[]): AreaFile[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { id } of files) {
    if (seen.has(id)) {
      duplicates.add(id)
    }
    seen.add(id)
  }
  return files.filter(
    (file) =>
      !duplicates.has(file.id) &&
      validName(file.id) &&
      validName(file.title) &&
      Number.isSafeInteger(file.size) &&
      file.size >= 0
  )
}

export function selectionSize(files: AreaFile[]) {
  const bytes = files.reduce((total, file) => total + file.size, 0)
  return { bytes, overLimit: files.length > folderFileLimit || bytes > folderBatchLimit }
}

export function planFolderFiles(
  selected: AreaFile[],
  organize: boolean,
  rules: ReadonlyMap<string, FolderCategory>,
  previous?: FileCategories
): FolderPlan {
  if (!organize) {
    return { selected }
  }
  const categories = new Map<AreaFile, FolderCategory>()
  for (const file of selected) {
    categories.set(file, previous?.get(file) ?? preferredCategory(file.title, rules))
  }
  return { selected, categories }
}

async function loadCopies(area: Area, { selected, categories }: FolderPlan, signal: AbortSignal) {
  const available = new Set(availableFiles(area.files))
  if (
    !selected.length ||
    selectionSize(selected).overLimit ||
    new Set(selected).size !== selected.length ||
    (categories && categories.size !== selected.length) ||
    selected.some(
      (file) => !available.has(file) || (categories && !isFolderCategory(categories.get(file)))
    )
  ) {
    throw new Error('Invalid selection')
  }
  const files: Extract<ColleagueFolderInput, { action: 'copy' }>['files'] = []
  for (const file of selected) {
    signal.throwIfAborted()
    const category = categories?.get(file)
    try {
      const { blob } = await readCopy(area.id, file.id)
      if (signal.aborted || blob.size !== file.size) {
        continue
      }
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (bytes.byteLength === file.size) {
        const copy = { name: file.title, bytes }
        files.push(category ? { ...copy, category } : copy)
      }
    } catch {
      // A missing library copy must not prevent exporting the remaining selected copies.
    }
  }
  return files
}

export async function runFolderAction(
  target: FolderTarget,
  action: FolderAction,
  plan: FolderPlan,
  signal: AbortSignal
): Promise<ColleagueFolderResult | undefined> {
  const { profileId, area, person } = target
  const key: ColleagueFolderKey = { profileId, areaId: area.id, personId: person.id }
  const input: ColleagueFolderInput =
    action === 'copy'
      ? { ...key, action, files: await loadCopies(area, plan, signal) }
      : { ...key, action }
  signal.throwIfAborted()
  const bridge = window.aiboWorkspace
  if (!bridge || !currentFolder(target) || (input.action === 'copy' && !input.files.length)) {
    return
  }
  const result = await bridge.colleagueFolder(input)
  if (
    !isRuntimePathAbsolute(result.folder) ||
    /\p{Cc}/u.test(result.folder) ||
    !Array.isArray(result.copies) ||
    !matchesFolderReceipt(input, result.copies) ||
    result.copies.some((path) => !path.split(/[/\\]/u).every(validName))
  ) {
    throw new Error('Invalid folder result')
  }
  return result
}
