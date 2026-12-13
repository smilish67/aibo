import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { currentWorkspaceId, matchWorkspace, workspaceCatalog } from '../area-catalog'
import { areaRoute } from '../area-navigation'
import { checkAreaWrites, matchesArea, updateArea, useAreas, type Area } from '../area-store'
import type { RecordsViewProps } from './model'
import { createNoteTask, type NoteTaskSource } from './note-task'

function currentArea(view: RecordsViewProps): Area | undefined {
  const { profileId, assignment, areaId } = view
  const app = useAppStore.getState()
  const data = useAreas.getState()
  if (
    !profileId ||
    !assignment ||
    assignment.area.id !== areaId ||
    view.kind !== 'arcadia' ||
    view.compact ||
    !app.workspaceSessionReady ||
    app.orcaProfileSwitching ||
    app.activePendingCreationId ||
    app.activeView !== 'terminal' ||
    app.activeOrcaProfileId !== profileId ||
    data.profileId !== profileId ||
    !data.ready ||
    data.conflict ||
    data.error
  ) {
    return
  }
  const targets = data.areas.filter((a) => a.id === areaId)
  const area = targets[0]
  const workspace = matchWorkspace(
    workspaceCatalog(app),
    currentWorkspaceId(app),
    app.activeWorkspaceExecutionHostId
  )
  if (
    targets.length !== 1 ||
    area.archived ||
    !workspace ||
    workspace.id !== assignment.worktreeId ||
    !matchesArea(area, workspace) ||
    !matchesArea(assignment.area, workspace) ||
    area.instance !== workspace.instance ||
    assignment.area.instance !== workspace.instance
  ) {
    return
  }
  const tab = selectActiveTabForWorktree(app, workspace.id)
  const route = tab?.contentType === 'aibo' ? areaRoute(tab.entityId) : undefined
  if (
    route?.kind === 'arcadia' &&
    route.areaId === areaId &&
    tab?.worktreeId === workspace.id &&
    (!tab.executionHostId || tab.executionHostId === workspace.host)
  ) {
    return area
  }
  return undefined
}

export async function saveNoteTask(
  view: RecordsViewProps,
  source: NoteTaskSource,
  fields: { title: string; details: string; due?: string },
  ticketId: string
): Promise<'saved' | 'stale' | 'invalid' | 'duplicate' | 'unconfirmed'> {
  const area = currentArea(view)
  if (!area || area.records.notes.some((note) => note.id === source.noteId && note.draft)) {
    return 'stale'
  }
  // Avoid replacing edits made while the form was open. Only the cited edition is pinned.
  const result = createNoteTask(area.records, source, fields, ticketId)
  if (!result.ok) {
    return result.reason
  }
  updateArea(area.id, { records: result.records })
  if (!(await checkAreaWrites())) {
    return 'unconfirmed'
  }
  const current = currentArea(view)
  if (!current?.records.tickets.some((t) => t.id === ticketId && t.fromNote?.key === source.key)) {
    return 'unconfirmed'
  }
  view.onOpen('tickets', ticketId)
  return 'saved'
}
