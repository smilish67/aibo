import { readdirSync, statSync, writeFileSync } from 'node:fs'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { colleagueFolder } from './colleague-folder'

const key = { profileId: 'local-default', areaId: 'area-1', personId: 'person-1' }
const prepare = { ...key, action: 'prepare' }
const failure = /^colleague_folder_unavailable$/
const file = (name: string, ...data: number[]) => ({ name, bytes: new Uint8Array(data) })
const copy = { ...key, action: 'copy', files: [file('first.txt', 1), file('second.txt', 2)] }

async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aibo-colleague-')))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  await mkdir(home, { mode: 0o700 })
  const opened: string[] = []
  const host = {
    home: () => home,
    activeProfileId: () => key.profileId,
    openFolder: async (folder: string) => {
      opened.push(folder)
      return ''
    }
  }
  return { root, home, opened, host }
}

it('reuses one opaque folder per profile, area and colleague, opening only that folder on reveal', async () => {
  const { home, host, opened } = await setup()
  const { folder } = await colleagueFolder(prepare, host)
  expect(folder).toBe(
    join(home, 'AiboCompanions', 'f3a18144035824585a93425746f84651380f29a7a8a1c583a3a6aa53b44d10a1')
  )
  const note = join(folder, 'personal.txt')
  await writeFile(note, 'mine')
  const other = [
    await colleagueFolder({ ...prepare, areaId: 'area-2' }, host),
    await colleagueFolder({ ...prepare, personId: 'person-2' }, host),
    await colleagueFolder(
      { ...prepare, profileId: 'other' },
      { ...host, activeProfileId: () => 'other' }
    )
  ]
  expect(new Set([folder, ...other.map((result) => result.folder)]).size).toBe(4)
  expect(await colleagueFolder(prepare, host)).toEqual({ folder, copies: [] })
  expect(opened).toEqual([])
  expect(await colleagueFolder({ ...key, action: 'reveal' }, host)).toEqual({ folder, copies: [] })
  expect(opened).toEqual([folder])
  expect(await readFile(note, 'utf8')).toBe('mine')
})

it('isolates concurrent batches and copies only the selected views in input order', async () => {
  const { host, opened } = await setup()
  const first = new Uint8Array([9, 1, 2, 9]).subarray(1, 3)
  const files = [{ name: '같은.txt', bytes: first }, file('같은.txt', 3), file('empty')]
  const request = { ...copy, files }
  const [a, b] = await Promise.all([colleagueFolder(request, host), colleagueFolder(request, host)])
  expect(a.folder).toBe(b.folder)
  expect(dirname(a.copies[0])).not.toBe(dirname(b.copies[0]))
  for (const { folder, copies } of [a, b]) {
    const batch = dirname(copies[0])
    expect(batch).toMatch(/^copy-[a-zA-Z0-9]+$/)
    expect(copies).toEqual([
      join(batch, '01-같은.txt'),
      join(batch, '02-같은.txt'),
      join(batch, '03-empty')
    ])
    const contents = await Promise.all(copies.map((path) => readFile(join(folder, path))))
    expect(contents.map((bytes) => [...bytes])).toEqual([[1, 2], [3], []])
    if (process.platform !== 'win32') {
      expect((await stat(folder)).mode & 0o777).toBe(0o700)
      expect((await stat(join(folder, batch))).mode & 0o777).toBe(0o700)
      expect((await stat(join(folder, copies[0]))).mode & 0o777).toBe(0o600)
    }
  }
  expect(opened).toEqual([])
})

it('contains hostile Windows and POSIX names, shortcuts, colliding leaves and multibyte titles', async () => {
  const { host } = await setup()
  const files = [
    file('C:\\secret\\NUL .txt. ', 1),
    file('\\\\host\\share\\COM¹.txt', 2),
    file('/etc/../../한글.txt', 3),
    file('..\\한글.txt', 4),
    file('../.git', 5),
    file('memo:stream?.lnk', 6),
    file('x\u202e.\0url', 7),
    file(`${'글'.repeat(260)}.pdf`, 8)
  ]
  const { folder, copies } = await colleagueFolder({ ...copy, files }, host)
  const leaves = copies.map((path) => basename(path))
  expect(leaves.slice(0, 7)).toEqual([
    '01-_NUL .txt',
    '02-_COM1.txt',
    '03-한글.txt',
    '04-한글.txt',
    '05-git',
    '06-memo_stream_.lnk.bin',
    '07-x_._url'
  ])
  expect(leaves[7]).toMatch(/^08-글+\.pdf$/)
  expect(Buffer.byteLength(leaves[7])).toBeLessThanOrEqual(255)
  const [batch] = await readdir(folder)
  expect(copies).toEqual(leaves.map((name) => join(batch, name)))
  expect(await readFile(join(folder, copies[2]))).toEqual(Buffer.from([3]))
  expect(await readFile(join(folder, copies[3]))).toEqual(Buffer.from([4]))
})

it('rejects invalid or oversized requests and stale profiles before preparing any directory', async () => {
  const { home, host, opened } = await setup()
  const chunk = { name: 'selected', bytes: new Uint8Array(2 * 1024 * 1024 + 1) }
  for (const value of [
    null,
    { ...key, action: 'write' },
    { ...prepare, areaId: '../workspace' },
    { ...prepare, personId: '' },
    { ...prepare, profileId: 'stale' },
    { ...copy, destination: home },
    { ...copy, executionHostId: 'ssh:remote' },
    { ...copy, files: [] },
    { ...copy, files: [file('ok'), { name: 'bad', bytes: [1] }] },
    { ...copy, files: [{ ...file('ok'), sourcePath: home }] },
    { ...copy, files: Array.from({ length: 17 }, () => file('empty')) },
    { ...copy, files: Array.from({ length: 16 }, () => chunk) }
  ]) {
    await expect(colleagueFolder(value, host)).rejects.toThrow(failure)
  }
  expect(await readdir(home)).toEqual([])
  expect(opened).toEqual([])
})

it('refuses a Git directory above home and a worktree marker added to a prepared folder', async () => {
  const { root, home, host } = await setup()
  await mkdir(join(root, '.git'))
  await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  await expect(colleagueFolder(copy, host)).rejects.toThrow(failure)
  expect(await readdir(home)).toEqual([])
  await rename(join(root, '.git', 'HEAD'), join(root, 'old'))
  const { folder } = await colleagueFolder(prepare, host)
  await writeFile(join(folder, '.git'), 'gitdir: ../admin')
  await expect(colleagueFolder(copy, host)).rejects.toThrow(failure)
  expect(await readdir(folder)).toEqual(['.git'])
})

it('never follows a redirected ancestor or reveals a replaced colleague folder', async () => {
  const { root, home, host, opened } = await setup()
  const outside = join(root, 'outside')
  await mkdir(outside)
  const base = join(home, 'AiboCompanions')
  await symlink(outside, base, 'junction')
  await expect(colleagueFolder(copy, host)).rejects.toThrow(failure)
  await rename(base, join(root, 'old-link'))
  const { folder } = await colleagueFolder(prepare, host)
  await rename(folder, join(root, 'old-folder'))
  await symlink(outside, folder, 'junction')
  await expect(colleagueFolder({ ...key, action: 'reveal' }, host)).rejects.toThrow(failure)
  await expect(colleagueFolder(copy, host)).rejects.toThrow(failure)
  expect(opened).toEqual([])
  expect(await readdir(outside)).toEqual([])
})

it.skipIf(process.platform === 'win32')(
  'refuses a writable shared directory without changing its mode',
  async () => {
    const { home, host } = await setup()
    const base = join(home, 'AiboCompanions')
    await mkdir(base)
    await chmod(base, 0o777)
    await expect(colleagueFolder(copy, host)).rejects.toThrow(failure)
    expect((await stat(base)).mode & 0o777).toBe(0o777)
    expect(await readdir(base)).toEqual([])
  }
)

// Trigger a concurrent change from observable disk state, independent of timing or call count.
function afterFirstFile(folder: string, change: (batch: string) => string) {
  let done = false
  let active = key.profileId
  return () => {
    if (!done) {
      const name = readdirSync(folder).find((entry) => entry.startsWith('copy-'))
      if (name) {
        const batch = join(folder, name)
        if (statSync(join(batch, '01-first.txt'), { throwIfNoEntry: false })?.size) {
          done = true
          active = change(batch)
        }
      }
    }
    return active
  }
}

it('rolls back an interrupted batch without deleting prior user files', async () => {
  const { host } = await setup()
  const { folder } = await colleagueFolder(prepare, host)
  await writeFile(join(folder, 'existing'), 'keep')
  const activeProfileId = afterFirstFile(folder, () => 'different')
  await expect(colleagueFolder(copy, { ...host, activeProfileId })).rejects.toThrow(failure)
  expect(await readdir(folder)).toEqual(['existing'])
  expect(await readFile(join(folder, 'existing'), 'utf8')).toBe('keep')
})

it('does not overwrite a collision or remove user changes made during rollback', async () => {
  const { host } = await setup()
  const { folder } = await colleagueFolder(prepare, host)
  const activeProfileId = afterFirstFile(folder, (batch) => {
    writeFileSync(join(batch, '01-first.txt'), 'my revision')
    writeFileSync(join(batch, '02-second.txt'), 'my file', { flag: 'wx' })
    return key.profileId
  })
  await expect(colleagueFolder(copy, { ...host, activeProfileId })).rejects.toThrow(failure)
  const [batch] = await readdir(folder)
  expect(await readFile(join(folder, batch, '01-first.txt'), 'utf8')).toBe('my revision')
  expect(await readFile(join(folder, batch, '02-second.txt'), 'utf8')).toBe('my file')
})

it('does not expose shell diagnostics or absolute paths on a failed reveal', async () => {
  const { host } = await setup()
  const openFolder = async (folder: string) => `OS denied access to ${folder}`
  await expect(
    colleagueFolder({ ...key, action: 'reveal' }, { ...host, openFolder })
  ).rejects.toThrow(failure)
})
