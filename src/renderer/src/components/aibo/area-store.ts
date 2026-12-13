import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { create } from 'zustand'
import { z } from 'zod'
import { defaultHome, normalizeHome, type HomeLayout } from './home/home-layout'
import {
  advanceRules,
  defaultChannels,
  defaultRecords,
  parseChannels,
  parseRecords,
  type AreaRecords,
  type SharedChannels
} from './records/model'
import { isArtifact, type Artifact } from './studio/artifact'
import type { AreaFile } from './files'
import { DocumentConflict, readDocuments, saveDocument } from './area-persistence'
import type { WorkspaceLink } from './area-catalog'
import { isSessionSnapshot, type SessionSnapshot } from './session-archive/metadata'

import { folderRulesSchema } from './characters/folder-rules'
import { colleagueSchema } from './colleagues/model'
import { dispatchSchema, requestOrigin } from './sessions/delegation'

const areaEnvelope = z.object({
  id: z.uuid(),
  title: z.string().min(1).max(120),
  projectId: z.string(),
  project: z.string(),
  binding: z.string(),
  instance: z.string().optional(),
  archived: z.boolean(),
  linkedIds: z.array(z.string()),
  history: z.array(z.custom<SessionSnapshot>(isSessionSnapshot)).default([]),
  draft: z.string().optional(),
  draftOrigin: requestOrigin.optional(),
  draftKey: z.uuid().optional(),
  defaultBrain: colleagueSchema.shape.agent.optional().catch(undefined),
  companionId: z.string().min(1).max(128).optional(),
  guideMotion: z.boolean().optional().catch(false),
  people: z.array(colleagueSchema).default([]),
  folderRules: folderRulesSchema,
  dispatches: z.array(dispatchSchema).default([]),
  generated: z.string().optional(),
  visitedAt: z.number().optional(),
  files: z.array(
    z.custom<AreaFile>(
      (file) =>
        !!file &&
        typeof file === 'object' &&
        'id' in file &&
        typeof file.id === 'string' &&
        'title' in file &&
        typeof file.title === 'string'
    )
  ),
  layout: z.unknown(),
  apps: z.array(z.custom<Artifact>(isArtifact)),
  records: z.unknown()
})
export type Area = Omit<z.infer<typeof areaEnvelope>, 'layout' | 'records'> & {
  layout: HomeLayout
  records: AreaRecords
}
type Snapshot = {
  profileId?: string
  areas: Area[]
  channels: SharedChannels
  ready: boolean
  error: string | null
  pending: boolean
  conflict: boolean
}

export const useAreas = create<Snapshot>(() => ({
  areas: [],
  channels: defaultChannels(),
  ready: false,
  error: null,
  conflict: false,
  pending: false
}))
const revisions = new Map<string, number>()
const unsaved = new Map<string, Area | SharedChannels>()
let writing = false
let loading = false
let profileId: string | undefined
let events: BroadcastChannel | undefined
let refreshNeeded = false
let queuedRetry: number | undefined
let retries = 0
let currentFlush: Promise<void> | undefined

function failure(reason: unknown): void {
  useAreas.setState({
    conflict: reason instanceof DocumentConflict,
    error: reason instanceof Error ? reason.message : '작업 영역에 접근하지 못했습니다.'
  })
}
export async function loadAreas(): Promise<void> {
  if (writing || loading || unsaved.size > 0) {
    return
  }
  loading = true
  try {
    profileId ??= (await window.api.orcaProfiles.list()).activeProfileId
    if (!profileId) {
      throw new Error('아이보 프로필을 확인할 수 없습니다.')
    }
    const entries = await readDocuments(profileId)
    if (writing || unsaved.size > 0) {
      return
    }
    const areas: Area[] = []
    let channels = defaultChannels()
    for (const { key, value } of entries) {
      if (key === 'channels') {
        const saved = parseChannels(value)
        if (!saved) {
          throw new Error('채널을 읽을 수 없습니다. 저장된 데이터는 유지됩니다.')
        }
        channels = saved
      } else {
        const raw = areaEnvelope.parse(value)
        const records = parseRecords(raw.records)
        if (raw.id !== key || !records || !raw.layout) {
          throw new Error('작업 영역을 읽지 못했습니다. 원본은 유지됩니다.')
        }
        areas.push({ ...raw, layout: normalizeHome(raw.layout), records })
      }
    }
    revisions.clear()
    for (const entry of entries) {
      revisions.set(entry.key, entry.revision)
    }
    useAreas.setState({ areas, channels, ready: true, error: null, conflict: false, profileId })
    if (!events && typeof BroadcastChannel !== 'undefined') {
      events = new BroadcastChannel(`aibo-area-updates:${profileId}`)
      events.onmessage = () => {
        if (writing || loading || unsaved.size > 0) {
          refreshNeeded = true
        } else {
          void loadAreas()
        }
      }
    }
  } catch (error) {
    failure(error)
  } finally {
    loading = false
    refreshIfIdle()
  }
}
function refreshIfIdle(): void {
  if (refreshNeeded && !writing && !loading && !unsaved.size) {
    refreshNeeded = false
    void loadAreas()
  }
}
export async function discardUnsaved(): Promise<void> {
  if (writing || loading) {
    return
  }
  clearTimeout(queuedRetry)
  unsaved.clear()
  useAreas.setState({ ready: false })
  await loadAreas()
}
export async function checkAreaWrites(): Promise<boolean> {
  await currentFlush
  return !writing && unsaved.size === 0
}
export function flushAreas(): Promise<void> {
  if (!writing) {
    currentFlush = writePending()
  }
  return currentFlush ?? Promise.resolve()
}
async function writePending(): Promise<void> {
  if (writing || !profileId) {
    return
  }
  clearTimeout(queuedRetry)
  writing = true
  useAreas.setState({ pending: true, error: null, conflict: false })
  try {
    while (unsaved.size) {
      const entry = unsaved.entries().next().value
      if (!entry) {
        break
      }
      const [id, value] = entry
      const version = await saveDocument(profileId, id, value, revisions.get(id) ?? 0)
      revisions.set(id, version)
      if (unsaved.get(id) === value) {
        unsaved.delete(id)
      }
    }
    retries = 0
    events?.postMessage('saved')
  } catch (error) {
    failure(error)
    if (!(error instanceof DocumentConflict) && retries < 3) {
      queuedRetry = window.setTimeout(() => void flushAreas(), 500 * 2 ** retries++)
    }
  } finally {
    writing = false
    useAreas.setState({ pending: false })
    refreshIfIdle()
  }
}
function persist(key: string, value: Area | SharedChannels): void {
  unsaved.set(key, value)
  if (!useAreas.getState().error) {
    void flushAreas()
  }
}
export function saveChannels(channels: SharedChannels): void {
  useAreas.setState({ channels })
  persist('channels', channels)
}
type AreaChange = Partial<Area> | ((area: Area) => Partial<Area>)

export function updateArea(id: string, change: AreaChange): void {
  const { areas } = useAreas.getState()
  const current = areas.find((area) => area.id === id)
  if (!current) {
    return
  }
  const patch = typeof change === 'function' ? change(current) : change
  const updated = { ...current, ...patch, id }
  useAreas.setState({ areas: areas.map((area) => (area.id === id ? updated : area)) })
  persist(id, updated)
}
export function createArea(workspace: WorkspaceLink, title: string): Area {
  if (!useAreas.getState().ready) {
    throw new Error('저장소를 확인하고 있습니다.')
  }
  const area: Area = {
    id: createNonSecureContextUuid(),
    title: title.trim().slice(0, 120) || '기본 영역',
    projectId: workspace.projectId,
    project: workspace.project,
    binding: workspace.key,
    instance: workspace.instance,
    archived: false,
    layout: defaultHome(),
    apps: [],
    files: [],
    records: defaultRecords(),
    history: [],
    people: [],
    dispatches: [],
    linkedIds: []
  }
  useAreas.setState((state) => ({ areas: [...state.areas, area] }))
  persist(area.id, area)
  return area
}
export function matchesArea(area: Area, workspace: WorkspaceLink): boolean {
  return (
    area.binding === workspace.key &&
    area.projectId === workspace.projectId &&
    (!area.instance || area.instance === workspace.instance)
  )
}
export function reconnectArea(area: Area, workspace: WorkspaceLink): Area {
  if (area.projectId !== workspace.projectId) {
    throw new Error('같은 프로젝트의 작업 공간을 선택하세요.')
  }
  const updated = {
    ...area,
    archived: false,
    binding: workspace.key,
    instance: workspace.instance,
    ...(matchesArea(area, workspace)
      ? {}
      : { draft: undefined, draftOrigin: undefined, draftKey: undefined, generated: undefined }),
    defaultBrain: matchesArea(area, workspace) ? area.defaultBrain : undefined,
    dispatches: matchesArea(area, workspace) ? area.dispatches : [],
    linkedIds: matchesArea(area, workspace) ? area.linkedIds : []
  }
  updateArea(area.id, updated)
  return updated
}
export function runRules(): void {
  for (const area of useAreas.getState().areas) {
    if (area.archived) {
      continue
    }
    const records = advanceRules(area.records)
    if (records !== area.records) {
      updateArea(area.id, { records })
    }
  }
}
export function downloadUnsaved(): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(Array.from(unsaved.entries()))], { type: 'application/json' })
  )
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'aibo-unsaved.json'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
