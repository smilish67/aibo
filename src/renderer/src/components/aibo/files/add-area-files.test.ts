// @orca-isolated-worker loadAreas retains its active profile and pending document queue across store resets.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import * as documents from '../area-persistence'
import { checkAreaWrites, discardUnsaved, loadAreas, updateArea, useAreas } from '../area-store'
import { defaultHome } from '../home/home-layout'
import { defaultRecords } from '../records/model'
import { addAreaFiles } from './add-area-files'
import * as library from './file-library'

const id = 'a9115f41-c168-49d3-b931-f8c176140495'
const file = (key: string): library.AreaFile => ({
  id: key,
  title: `${key}.txt`,
  kind: 'text',
  size: 1,
  addedAt: 1
})
const saved = {
  id,
  title: 'Review',
  project: 'Show',
  projectId: 'local',
  binding: 'work',
  instance: 'one',
  archived: false,
  linkedIds: [],
  layout: defaultHome(),
  records: defaultRecords(),
  files: [file('old')],
  apps: []
}
const current = () => useAreas.getState().areas[0]
const listed = () => current().files.map((row) => row.id)
const copies = new Set<string>()

beforeEach(async () => {
  vi.stubGlobal('BroadcastChannel', undefined)
  vi.stubGlobal('window', {
    api: { orcaProfiles: { list: async () => ({ activeProfileId: 'one' }) } }
  })
  useAppStore.setState({ activeOrcaProfileId: 'one', orcaProfileSwitching: false })
  vi.spyOn(documents, 'readDocuments').mockResolvedValue([{ key: id, revision: 1, value: saved }])
  vi.spyOn(documents, 'saveDocument').mockImplementation(
    async (_profile, _id, _value, revision) => revision + 1
  )
  copies.clear()
  copies.add('old')
  vi.spyOn(library, 'removeCopy').mockImplementation(async (owner, key) => {
    if (owner === id) {
      copies.delete(key)
    }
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

function startCopy() {
  const gate = Promise.withResolvers<void>()
  vi.spyOn(library, 'importAreaFiles').mockImplementation(async () => {
    await gate.promise
    copies.add('late')
    return [file('late')]
  })
  const result = addAreaFiles(current(), [new File(['a'], 'late.txt')], () => {
    throw new Error('Copy cleanup failed')
  })
  return { finish: gate.resolve, result }
}

it('merges a late copy without reviving a deleted file or dropping a newer one', async () => {
  const copy = startCopy()
  updateArea(id, { files: [file('new')] })
  copy.finish()
  await copy.result
  expect(listed()).toEqual(['late', 'new'])
})

it.each([
  { reason: 'profile switch', change: () => useAppStore.setState({ activeOrcaProfileId: 'two' }) },
  { reason: 'workspace replacement', change: () => updateArea(id, { instance: 'two' }) }
])('removes only the incoming copy after a $reason', async ({ change }) => {
  const copy = startCopy()
  change()
  copy.finish()
  expect(await copy.result).toEqual([])
  expect(listed()).toEqual(['old'])
  expect([...copies]).toEqual(['old'])
})

it.each([
  { outcome: 'detached', latestFiles: [file('old')], expected: ['old'] },
  {
    outcome: 'still referenced',
    latestFiles: [file('old'), file('late')],
    expected: ['old', 'late']
  }
])(
  'holds conflicted bytes until the latest document is loaded ($outcome)',
  async ({ latestFiles, expected }) => {
    vi.mocked(documents.saveDocument).mockRejectedValueOnce(new documents.DocumentConflict())
    const copy = startCopy()
    copy.finish()
    await copy.result
    expect(await checkAreaWrites()).toBe(false)
    expect(listed()).toEqual(['late', 'old'])
    const latest = Promise.withResolvers<Awaited<ReturnType<typeof documents.readDocuments>>>()
    vi.mocked(documents.readDocuments).mockReturnValueOnce(latest.promise)
    const reload = discardUnsaved()
    expect([...copies]).toEqual(['old', 'late'])
    latest.resolve([{ key: id, revision: 2, value: { ...saved, files: latestFiles } }])
    await reload
    expect(listed()).toEqual(expected)
    expect([...copies]).toEqual(expected)
  }
)
