import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { workspaceKeyOfRow } from '../../../../../shared/workspace/identity/workspace-scope'
import {
  currentWorkspaceId,
  matchWorkspace,
  workspaceCatalog,
  type WorkspaceLink
} from '../area-catalog'
import { checkAreaWrites, matchesArea, updateArea, useAreas, type Area } from '../area-store'
import { localDate, newDraft, type Draft } from '../records/model'

export type WebClip = { text: string; origin: string; capturedAt: number }
export type ClipScope = { profileId?: string; workspace?: WorkspaceLink }
export type AreaChoice = { id: string; title: string; explicit: boolean }
type AreaState = ReturnType<typeof useAreas.getState>

export function clipMaterial(
  clip: WebClip,
  labels: { reference: string; source: string; accessed: string }
) {
  const date = new Date(clip.capturedAt)
  if (!Number.isFinite(date.getTime()) || !clip.origin || Array.from(clip.text).length > 3000) {
    return
  }
  // Match Arcadia's quote boundaries, including Unicode line and direction controls.
  const lines = clip.text
    .split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/u)
    .map((line) => line.replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' '))
  const text = lines.join('\n')
  if (!text.trim()) {
    return
  }
  const accessed = localDate(date)
  return {
    text,
    accessed,
    body: [labels.reference, ...lines.map((line) => `> ${line}`)].join('\n'),
    citation: `${labels.source} · ${clip.origin}\n${labels.accessed} · ${accessed}`
  }
}

export function clipProfile(app: AppState, worktreeId: string): string | undefined {
  if (
    !worktreeId ||
    app.orcaProfileSwitching ||
    !app.activeOrcaProfileId ||
    !app.workspaceSessionReady ||
    app.activeView !== 'terminal' ||
    app.activePendingCreationId ||
    app.activeWorktreeId !== worktreeId ||
    currentWorkspaceId(app) !== worktreeId ||
    (app.activeWorkspaceKey && app.activeWorkspaceKey !== workspaceKeyOfRow(worktreeId)) ||
    (app.activeWorkspaceExecutionHostId && app.activeWorkspaceExecutionHostId !== 'local')
  ) {
    return
  }
  return app.activeOrcaProfileId
}

export function clipAreas(
  expected: ClipScope,
  { profileId, workspace }: ClipScope,
  data: AreaState
): Area[] | 'changed' | 'blocked' | 'loading' {
  if (
    !profileId ||
    profileId !== expected.profileId ||
    !workspace ||
    !expected.workspace ||
    workspace.host !== 'local' ||
    workspace.host !== expected.workspace.host ||
    workspace.id !== expected.workspace.id ||
    workspace.key !== expected.workspace.key ||
    workspace.instance !== expected.workspace.instance ||
    workspace.projectId !== expected.workspace.projectId ||
    (data.ready && data.profileId !== profileId)
  ) {
    return 'changed'
  }
  if (data.error !== null || data.conflict) {
    return 'blocked'
  }
  if (!data.ready) {
    return 'loading'
  }
  const matches = data.areas.filter(
    (area) => !area.archived && area.instance === workspace.instance && matchesArea(area, workspace)
  )
  // updateArea writes every row with this ID, even an archived or disconnected duplicate.
  const ids = new Set(matches.map((area) => area.id))
  if (data.areas.filter((area) => ids.has(area.id)).length !== ids.size) {
    return 'blocked'
  }
  return matches
}

export function selectedClipArea(areas: Area[], choice?: AreaChoice): Area | undefined {
  if (!choice || (!choice.explicit && areas.length !== 1)) {
    return
  }
  return areas.find((area) => area.id === choice.id && area.title === choice.title)
}

export function liveClipAreas(scope: ClipScope, valid: () => boolean): Area[] | undefined {
  const id = scope.workspace?.id
  try {
    if (!id || !valid()) {
      return
    }
  } catch {
    return
  }
  const app = useAppStore.getState()
  const data = useAreas.getState()
  const profileId = clipProfile(app, id)
  const workspace = matchWorkspace(workspaceCatalog(app), id, app.activeWorkspaceExecutionHostId)
  const areas = clipAreas(scope, { profileId, workspace }, data)
  return !data.pending && Array.isArray(areas) ? areas : undefined
}

export function currentClipDraft(
  scope: ClipScope,
  choice: AreaChoice,
  noteId: string,
  valid: () => boolean
): Area | undefined {
  const current = liveClipAreas(scope, valid)?.find(
    (area) => area.id === choice.id && area.title === choice.title
  )
  const notes = current?.records.notes.filter((note) => note.id === noteId)
  return notes?.length === 1 && notes[0].draft && !notes[0].versions.length ? current : undefined
}

export async function saveClipDraft(
  scope: ClipScope,
  choice: AreaChoice,
  { title, body, citation }: Pick<Draft, 'title' | 'body' | 'citation'>,
  valid: () => boolean
): Promise<'changed' | 'unconfirmed' | { noteId: string }> {
  const areas = liveClipAreas(scope, valid)
  const area = areas && selectedClipArea(areas, choice)
  if (!area || !title.trim() || title.length > 300 || !body.trim() || !citation.trim()) {
    return 'changed'
  }
  const note = { ...newDraft(), draft: { title: title.trim(), body, citation } }
  if (area.records.notes.some((row) => row.id === note.id)) {
    return 'changed'
  }
  updateArea(area.id, ({ records }) => ({
    records: { ...records, notes: [note, ...records.notes] }
  }))
  // A failed flush leaves this same note in the recovery queue. Never append a retry.
  if (!(await checkAreaWrites())) {
    return 'unconfirmed'
  }
  return { noteId: note.id }
}
