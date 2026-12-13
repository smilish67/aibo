// @orca-isolated-worker The area store retains its profile, revisions and pending writes across resets.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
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
import { defaultRecords, type RecordsViewProps } from './model'
import { noteTaskSource } from './note-task'
import { saveNoteTask } from './save-note-task'

const repo = { id: 'repo', path: 'fixture', displayName: 'Project', badgeColor: '', addedAt: 0 }
const tree = makeWorktree({
  id: 'repo::fixture',
  repoId: repo.id,
  path: repo.path,
  instanceId: 'one'
})
const edition = { title: '자막 검토', body: '두 줄 이내', citation: '제작 회의', approvedAt: 12 }
const area: Area = {
  id: '947a3500-fd30-444e-924d-d728deae74c7',
  title: 'Review',
  project: repo.displayName,
  projectId: '["local","repo"]',
  binding: 'local|repo::fixture',
  instance: tree.instanceId,
  archived: false,
  layout: defaultHome(),
  records: { ...defaultRecords(), notes: [{ id: 'note', versions: [edition] }] },
  apps: [],
  files: [],
  linkedIds: [],
  history: [],
  people: [],
  dispatches: []
}
// Both areas have the same edition in the same worktree. Only the active area's form may write.
const other = { ...area, id: '335b6f53-0293-48b0-8e49-ebbdfbf50357', title: 'Other' }
const tabs: Tab[] = [area, other].map((item, index) => ({
  id: `tab-${index}`,
  groupId: `group-${index}`,
  entityId: `aibo/${item.id}/arcadia`,
  contentType: 'aibo',
  worktreeId: tree.id,
  executionHostId: 'local',
  label: item.title,
  createdAt: 12,
  customLabel: null,
  color: null,
  sortOrder: 0
}))
const saved = new Map<string, Awaited<ReturnType<typeof documents.readDocuments>>[number]>()
const current = () => useAreas.getState().areas[0]
const fields = { title: '예고편 검수', details: '첫 장면 확인', due: '2028-02-29' }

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
    worktreesByRepo: { repo: [tree] },
    unifiedTabsByWorktree: { [tree.id]: tabs },
    groupsByWorktree: {
      [tree.id]: tabs.map((tab) => ({
        id: tab.groupId,
        worktreeId: tree.id,
        activeTabId: tab.id,
        tabOrder: [tab.id]
      }))
    },
    activeGroupIdByWorktree: { [tree.id]: tabs[0].groupId }
  })
  saved.clear()
  for (const value of [area, other]) {
    saved.set(value.id, { key: value.id, revision: 1, value })
  }
  vi.spyOn(documents, 'readDocuments').mockImplementation(async () => [...saved.values()])
  vi.spyOn(documents, 'saveDocument').mockImplementation(async (profile, key, value, expected) => {
    if (profile !== 'profile') {
      throw new documents.DocumentConflict('Unexpected profile')
    }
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

function review() {
  const item = current()
  const source = noteTaskSource(item.records, 'note')!
  const view: RecordsViewProps = {
    profileId: 'profile',
    areaId: item.id,
    title: item.title,
    assignment: { area: item, worktreeId: tree.id },
    kind: 'arcadia',
    compact: false,
    records: item.records,
    channels: useAreas.getState().channels,
    files: [],
    onChange: vi.fn(),
    onChannels: vi.fn(),
    onOpen: vi.fn(),
    onFile: vi.fn(),
    onRequest: vi.fn()
  }
  return { open: view.onOpen, save: (id = 'task') => saveNoteTask(view, source, fields, id) }
}

it('merges with newer local changes and persists one follow-up across double submit and reload', async () => {
  const { save, open } = review()
  const appointment = { id: 'meeting', title: '검수 회의', date: '2028-02-27', details: '' }
  updateArea(area.id, {
    draft: '별도 요청',
    records: { ...current().records, appointments: [appointment] }
  })
  const pending = save()
  expect(open).not.toHaveBeenCalled()
  expect(await save('second')).toBe('duplicate')
  expect(await pending).toBe('saved')
  expect(open).toHaveBeenCalledExactlyOnceWith('tickets', 'task')
  await loadAreas()
  expect(current().draft).toBe('별도 요청')
  expect(current().records.appointments).toEqual([appointment])
  expect(current().records.tickets).toEqual([
    expect.objectContaining({
      ...fields,
      id: 'task',
      fromNote: noteTaskSource(area.records, 'note')
    })
  ])
  expect(await review().save('again')).toBe('duplicate')
  expect(useAreas.getState().areas[1].records.tickets).toEqual([])
})

it('rejects an old form after switching profiles, areas or replacing the same workspace', async () => {
  const { save, open } = review()
  useAppStore.setState({ activeOrcaProfileId: 'other' })
  expect(await save()).toBe('stale')
  useAppStore.setState({ activeOrcaProfileId: 'profile' })
  useAreas.setState({ profileId: 'other' })
  expect(await save()).toBe('stale')
  useAreas.setState({ profileId: 'profile' })
  useAppStore.setState({ activeGroupIdByWorktree: { [tree.id]: tabs[1].groupId } })
  expect(await save()).toBe('stale')
  useAppStore.setState({
    activeGroupIdByWorktree: { [tree.id]: tabs[0].groupId },
    worktreesByRepo: { repo: [{ ...tree, instanceId: 'replacement' }] }
  })
  useAreas.setState({ areas: [{ ...current(), instance: 'replacement' }, other] })
  expect(await save()).toBe('stale')
  expect(open).not.toHaveBeenCalled()
  expect(documents.saveDocument).not.toHaveBeenCalled()
})

it('prevents a stale follow-up when a new draft appears before submit', async () => {
  const { save, open } = review()
  updateArea(area.id, {
    records: {
      ...current().records,
      notes: [{ id: 'note', versions: [edition], draft: { ...edition, body: '수정 중' } }]
    }
  })
  expect(await save()).toBe('stale')
  expect(open).not.toHaveBeenCalled()
  expect(current().records.tickets).toEqual([])
})

it('refuses to bind an open form to a newer approval in the same area', async () => {
  const { save, open } = review()
  const versions = [edition, { ...edition, body: '한 줄 이내', approvedAt: 25 }]
  updateArea(area.id, { records: { ...current().records, notes: [{ id: 'note', versions }] } })
  expect(await save()).toBe('stale')
  expect(open).not.toHaveBeenCalled()
  expect(await checkAreaWrites()).toBe(true)
  await loadAreas()
  expect(current().records.notes[0].versions).toEqual(versions)
  expect(current().records.tickets).toEqual([])
})

it('keeps the original ticket without navigating away from a newly active group during the write', async () => {
  const { save, open } = review()
  const pending = save()
  expect(useAreas.getState().pending).toBe(true)
  useAppStore.setState({ activeGroupIdByWorktree: { [tree.id]: tabs[1].groupId } })
  expect(await pending).toBe('unconfirmed')
  expect(open).not.toHaveBeenCalled()
  await loadAreas()
  expect(current().records.tickets.map((ticket) => ticket.id)).toEqual(['task'])
  expect(useAreas.getState().areas[1].records.tickets).toEqual([])
})

it('does not open a ticket removed by a later write in the same flush', async () => {
  const { save, open } = review()
  const before = current().records
  const pending = save()
  updateArea(area.id, { records: before })
  expect(await pending).toBe('unconfirmed')
  expect(open).not.toHaveBeenCalled()
  await loadAreas()
  expect(current().records.tickets).toEqual([])
})

it('keeps a conflicted write recoverable without claiming success or overwriting newer data', async () => {
  const { save, open } = review()
  saved.set(area.id, { key: area.id, revision: 2, value: { ...area, draft: '다른 창의 수정' } })
  expect(await save()).toBe('unconfirmed')
  expect(await checkAreaWrites()).toBe(false)
  expect(useAreas.getState().conflict).toBe(true)
  expect(await save('retry')).toBe('stale')
  expect(current().records.tickets.map((ticket) => ticket.id)).toEqual(['task'])
  expect(open).not.toHaveBeenCalled()
  await discardUnsaved()
  expect(current().draft).toBe('다른 창의 수정')
  expect(current().records.tickets).toEqual([])
})
