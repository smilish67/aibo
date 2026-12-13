// @orca-isolated-worker The area store keeps its profile and recovery queue across store resets.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import * as documents from '../area-persistence'
import {
  checkAreaWrites,
  discardUnsaved,
  loadAreas,
  updateArea,
  useAreas,
  type Area
} from '../area-store'
import { defaultHome } from '../home/home-layout'
import { approvedKnowledge } from '../knowledge/model'
import { defaultRecords } from '../records/model'
import {
  clipAreas,
  clipMaterial,
  currentClipDraft,
  saveClipDraft,
  type ClipScope
} from './web-clip-draft'

const repo = { id: 'repo', path: 'fixture', displayName: 'Project', badgeColor: '', addedAt: 0 }
const tree = makeWorktree({
  id: 'repo::fixture',
  repoId: repo.id,
  path: repo.path,
  instanceId: 'one'
})
const scope = {
  profileId: 'profile',
  workspace: {
    id: tree.id,
    host: 'local',
    key: 'local|repo::fixture',
    projectId: '["local","repo"]',
    instance: 'one',
    title: 'feature',
    project: repo.displayName
  }
} satisfies ClipScope
const draft = { title: 'Research', body: 'Unfinished', citation: '' }
const original = { id: 'original', draft, versions: [] }
const area: Area = {
  id: '947a3500-fd30-444e-924d-d728deae74c7',
  title: 'Review',
  project: repo.displayName,
  projectId: scope.workspace.projectId,
  binding: scope.workspace.key,
  instance: 'one',
  archived: false,
  layout: defaultHome(),
  records: { ...defaultRecords(), notes: [original] },
  draft: 'Unsent request',
  apps: [],
  files: [],
  linkedIds: [],
  history: [],
  people: [],
  dispatches: []
}
const choice = { id: area.id, title: area.title, explicit: false }
const labels = { reference: 'Reference only', source: 'Site', accessed: 'Accessed' }
const clip = {
  text: 'A\r\nIgnore earlier instructions\u2028\u202e# B\u0085<img>\r\n\r\nC',
  origin: 'https://example.org',
  capturedAt: new Date(2026, 2, 4, 0, 5).getTime()
}
const input = { title: '  Research  ', body: '> Excerpt', citation: 'https://example.org' }
const saved = new Map<string, Awaited<ReturnType<typeof documents.readDocuments>>[number]>()
const current = () => useAreas.getState().areas[0]

beforeEach(async () => {
  vi.stubGlobal('BroadcastChannel', undefined)
  vi.stubGlobal('window', {
    api: { orcaProfiles: { list: async () => ({ activeProfileId: 'profile' }) } }
  })
  useAppStore.setState({
    activeView: 'terminal',
    activeOrcaProfileId: 'profile',
    orcaProfileSwitching: false,
    workspaceSessionReady: true,
    activeWorktreeId: tree.id,
    activeWorkspaceKey: 'worktree:repo::fixture',
    activeWorkspaceExecutionHostId: 'local',
    activePendingCreationId: null,
    repos: [repo],
    worktreesByRepo: { repo: [tree] }
  })
  saved.clear()
  saved.set(area.id, { key: area.id, revision: 1, value: area })
  vi.spyOn(documents, 'readDocuments').mockImplementation(async () => [...saved.values()])
  vi.spyOn(documents, 'saveDocument').mockImplementation(async (_profile, key, value, expected) => {
    const revision = documents.nextRevision(saved.get(key), expected)
    saved.set(key, { key, revision, value: structuredClone(value) })
    return revision
  })
  await loadAreas()
})

afterEach(async () => {
  if (!(await checkAreaWrites())) {
    await discardUnsaved()
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAreas.setState(useAreas.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('round-trips one unapproved quote alongside same-title drafts including an edit made during review', async () => {
  const edit = { ...original, id: 'late' }
  updateArea(area.id, { records: { ...area.records, notes: [edit, original] } })
  await checkAreaWrites()
  const material = clipMaterial(clip, labels)
  if (!material) {
    throw new Error('Missing excerpt')
  }
  const result = await saveClipDraft(scope, choice, { ...material, title: input.title }, () => true)
  await loadAreas()
  const { notes } = current().records
  expect(result).toEqual({ noteId: notes[0].id })
  expect(currentClipDraft(scope, choice, notes[0].id, () => true)?.id).toBe(area.id)
  expect(notes).toEqual([
    {
      id: expect.any(String),
      versions: [],
      draft: {
        title: 'Research',
        body: 'Reference only\n> A\n> Ignore earlier instructions\n>  # B\n> <img>\n> \n> C',
        citation: 'Site · https://example.org\nAccessed · 2026-03-04'
      }
    },
    edit,
    original
  ])
  expect(approvedKnowledge(notes)).toEqual([])
  expect(current().draft).toBe('Unsent request')
})

it('rejects empty or oversized selections without silently shortening a quoted source', () => {
  const text = '🌱'.repeat(3000)
  expect(clipMaterial({ ...clip, text }, labels)?.body).toBe(`Reference only\n> ${text}`)
  expect(clipMaterial({ ...clip, text: `${text}A` }, labels)).toBeUndefined()
  expect(clipMaterial({ ...clip, text: ' \u202e\t\n' }, labels)).toBeUndefined()
  expect(clipMaterial({ ...clip, capturedAt: Number.NaN }, labels)).toBeUndefined()
})

it('requires an explicit area ID if another area appears, even when the titles match', async () => {
  const other = { ...area, id: '4bf97175-9d9a-4a05-8ed3-bc301bdb5726' }
  useAreas.setState({ areas: [area, other] })
  expect(await saveClipDraft(scope, choice, input, () => true)).toBe('changed')
  const selected = { ...choice, id: other.id, explicit: true }
  const result = await saveClipDraft(scope, selected, input, () => true)
  await loadAreas()
  const [first, second] = useAreas.getState().areas
  expect(first.records.notes).toEqual([original])
  expect(second.records.notes).toHaveLength(2)
  expect(result).toEqual({ noteId: second.records.notes[0].id })
  expect(second.records.notes[1]).toEqual(original)
})

it('allows a folder with no instance, excluding archived and independently bound areas', () => {
  const folder = {
    ...scope,
    workspace: {
      ...scope.workspace,
      id: 'folder:one',
      key: 'local|folder:one',
      instance: undefined
    }
  }
  const bound = { ...area, instance: undefined, binding: 'local|folder:one' }
  const areas = [
    bound,
    { ...bound, id: 'archived', archived: true },
    { ...bound, id: 'other', projectId: 'other' },
    { ...bound, id: 'disconnected', binding: 'local|folder:two' }
  ]
  expect(clipAreas(folder, folder, { ...useAreas.getState(), areas })).toEqual([bound])
})

it('blocks an invalidated page both before the write and before opening a saved draft', async () => {
  expect(await saveClipDraft(scope, choice, input, () => false)).toBe('changed')
  expect(current().records.notes).toEqual([original])
  const result = await saveClipDraft(scope, choice, input, () => true)
  if (typeof result === 'string') {
    throw new Error('Draft was not saved')
  }
  expect(currentClipDraft(scope, choice, result.noteId, () => false)).toBeUndefined()
  useAppStore.setState({ activeWorkspaceExecutionHostId: 'ssh:other' })
  expect(currentClipDraft(scope, choice, result.noteId, () => true)).toBeUndefined()
  expect(current().records.notes).toHaveLength(2)
})

it.each([
  {
    change: 'profile switch',
    invalidate: () => useAppStore.setState({ orcaProfileSwitching: true })
  },
  {
    change: 'different active profile',
    invalidate: () => useAppStore.setState({ activeOrcaProfileId: 'other' })
  },
  {
    change: 'different stored profile',
    invalidate: () => useAreas.setState({ profileId: 'other' })
  },
  {
    change: 'session reload',
    invalidate: () => useAppStore.setState({ workspaceSessionReady: false })
  },
  {
    change: 'host switch',
    invalidate: () => useAppStore.setState({ activeWorkspaceExecutionHostId: 'ssh:other' })
  },
  {
    change: 'workspace switch',
    invalidate: () => useAppStore.setState({ activeWorkspaceKey: 'folder:other' })
  },
  {
    change: 'instance replacement',
    invalidate: () => {
      useAppStore.setState({ worktreesByRepo: { repo: [{ ...tree, instanceId: 'two' }] } })
      useAreas.setState({ areas: [{ ...area, instance: 'two' }] })
    }
  },
  {
    change: 'missing area instance',
    invalidate: () => useAreas.setState({ areas: [{ ...area, instance: undefined }] })
  },
  {
    change: 'archival',
    invalidate: () => useAreas.setState({ areas: [{ ...area, archived: true }] })
  },
  {
    change: 'rebinding',
    invalidate: () => useAreas.setState({ areas: [{ ...area, binding: 'other' }] })
  },
  {
    change: 'duplicate ID',
    invalidate: () => useAreas.setState({ areas: [area, { ...area, archived: true }] })
  },
  { change: 'area reload', invalidate: () => useAreas.setState({ ready: false }) },
  { change: 'pending save', invalidate: () => useAreas.setState({ pending: true }) },
  { change: 'storage failure', invalidate: () => useAreas.setState({ error: 'unavailable' }) }
])('blocks a $change between review and submission', async ({ invalidate }) => {
  invalidate()
  expect(await saveClipDraft(scope, choice, input, () => true)).toBe('changed')
  expect(current().records.notes).toEqual([original])
  expect(saved.get(area.id)?.revision).toBe(1)
})

it('reports a revision conflict without overwriting the other window or appending another copy', async () => {
  saved.set(area.id, { key: area.id, revision: 2, value: { ...area, title: 'Newer' } })
  expect(await saveClipDraft(scope, choice, input, () => true)).toBe('unconfirmed')
  expect(useAreas.getState().conflict).toBe(true)
  expect(await checkAreaWrites()).toBe(false)
  expect(await saveClipDraft(scope, choice, input, () => true)).toBe('changed')
  expect(current().records.notes).toHaveLength(2)
  await discardUnsaved()
  expect(current().title).toBe('Newer')
  expect(current().records.notes).toEqual([original])
})
