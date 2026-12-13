import { sameMediaBytes } from './same-media-bytes'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { currentWorkspaceId, matchWorkspace, workspaceCatalog } from '../area-catalog'
import { checkAreaWrites, matchesArea, updateArea, useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { hasCopyReference } from '../files/appearance-copies'
import { importAreaFiles, readCopy, removeCopy, type AreaFile } from '../files/file-library'
import { savePeople } from '../sessions/delegation'
import { inspectMedia, isModelFile, type Media } from './assets'
import { maxVrmBytes } from './vrm-model'

export type AppearanceDraft = { id: string; title: string; media: Media }
type Check = () => void

export async function previewAppearance(file: File): Promise<AppearanceDraft> {
  const title = file.name.split(/[/\\]/).at(-1)?.trim() ?? ''
  if (!title || !file.size || file.size > maxVrmBytes) {
    throw new Error('Invalid appearance file')
  }
  // Preview and save the same bytes, even if the original changes on disk.
  const blob = await new Response(file.stream()).blob()
  if (blob.size !== file.size) {
    throw new Error('Incomplete appearance file')
  }
  const media = await inspectMedia(blob, title)
  return { id: createNonSecureContextUuid(), title, media }
}

export async function sameAppearance(area: Area, modelId: string, draft: AppearanceDraft) {
  const file = area.files.find((row) => row.id === modelId)
  const next = draft.media.blob
  if (!file || file.title !== draft.title || file.size !== next.size) {
    return false
  }
  // A new file may have the same name and size. Reuse the original only for identical bytes.
  const saved = await readCopy(area.id, file.id)
  return sameMediaBytes(saved.blob, next)
}

export async function inStudio(
  area: Area,
  profileId: string,
  isEditing: () => boolean,
  run: (check: Check) => Promise<void>
): Promise<void> {
  const initial = useAppStore.getState()
  const workspace = matchWorkspace(
    workspaceCatalog(initial),
    currentWorkspaceId(initial),
    initial.activeWorkspaceExecutionHostId
  )
  const tab = workspace && selectActiveTabForWorktree(initial, workspace.id)
  let stale = false
  function invalidate() {
    const app = useAppStore.getState()
    const data = useAreas.getState()
    const current = workspace && selectActiveTabForWorktree(app, workspace.id)
    stale ||=
      !workspace ||
      !tab ||
      !current ||
      current.id !== tab.id ||
      current.worktreeId !== workspace.id ||
      current.contentType !== 'aibo' ||
      current.entityId !== `aibo/${area.id}/characters` ||
      (!!current.executionHostId && current.executionHostId !== workspace.host) ||
      app.activeView !== 'terminal' ||
      app.activeOrcaProfileId !== profileId ||
      app.orcaProfileSwitching ||
      !app.workspaceSessionReady ||
      !!app.activePendingCreationId ||
      (!!app.activeWorktreeId && app.activeWorktreeId !== workspace.id) ||
      currentWorkspaceId(app) !== workspace.id ||
      (!!app.activeWorkspaceExecutionHostId &&
        app.activeWorkspaceExecutionHostId !== workspace.host) ||
      !data.ready ||
      data.profileId !== profileId ||
      data.areas.find((row) => row.id === area.id) !== area ||
      area.archived
  }
  function check() {
    invalidate()
    const app = useAppStore.getState()
    const current = matchWorkspace(
      workspaceCatalog(app),
      currentWorkspaceId(app),
      app.activeWorkspaceExecutionHostId
    )
    if (
      stale ||
      !isEditing() ||
      !current ||
      !matchesArea(area, current) ||
      current.instance !== workspace?.instance
    ) {
      throw new DOMException('Character editor changed', 'AbortError')
    }
  }
  check()
  // Retained tabs can switch away and back between two awaits.
  const stopApp = useAppStore.subscribe(invalidate)
  const stopArea = useAreas.subscribe(invalidate)
  try {
    await run(check)
  } finally {
    stopArea()
    stopApp()
  }
}

export class AreaWritePending extends Error {}

export async function saveAppearance(
  area: Area,
  person: Colleague,
  draft: AppearanceDraft | undefined,
  editing: boolean,
  check: Check
): Promise<AreaFile | undefined> {
  function checkWrite() {
    check()
    const state = useAreas.getState()
    if (state.error || state.conflict) {
      throw new AreaWritePending()
    }
  }
  if (!(await checkAreaWrites())) {
    throw new AreaWritePending()
  }
  checkWrite()
  if (area.people.filter((row) => row.id === person.id).length !== (editing ? 1 : 0)) {
    throw new DOMException('Character changed', 'AbortError')
  }
  const { character } = person
  const selected = character?.modelId
  if (!character || !draft || draft.id !== selected) {
    if (selected && !area.files.some((f) => f.id === selected && isModelFile(f))) {
      throw new Error('Missing appearance')
    }
    return
  }
  const { blob } = draft.media
  const [copy] = await importAreaFiles(area.id, [
    new File([blob], draft.title, { type: blob.type })
  ])
  if (!copy || hasCopyReference(area, copy.id)) {
    throw new Error('Invalid appearance copy')
  }
  try {
    checkWrite()
    const saved = { ...person, character: { ...character, modelId: copy.id } }
    const people = editing
      ? area.people.map((row) => (row.id === saved.id ? saved : row))
      : [...area.people, saved]
    // Publish the file and the colleague in a single document revision.
    updateArea(area.id, { ...savePeople(area, people), files: [copy, ...area.files] })
    return copy
  } catch (error) {
    const live = useAreas.getState().areas.find((row) => row.id === area.id)
    if (!live || !hasCopyReference(live, copy.id)) {
      await removeCopy(area.id, copy.id)
    }
    throw error
  }
}
