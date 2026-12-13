import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { CompanionSettings } from './companion-settings'

const fingerprint = 'a'.repeat(64)
const approved = { keep: true, fingerprint, scale: 1.4, placement: 'floating' }

async function setup(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'aibo-settings-'))
  onTestFinished(() => rm(directory, { force: true, recursive: true }))
  return directory
}

it('serializes changes arriving during initialization and flushes a final revoke on close', async () => {
  const directory = await setup()
  const file = join(directory, 'settings.json')
  await writeFile(file, JSON.stringify(approved))
  const settings = new CompanionSettings(file)
  const position = { x: 12, y: 13, width: 250, height: 340 }
  const writes = [
    settings.update({ last: position }),
    settings.update({ keep: false, fingerprint: undefined }),
    settings.update({ placement: 'attached' })
  ]
  await settings.flush()
  const saved = { keep: false, placement: 'attached', scale: 1.4, last: position }
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(saved)
  expect(await readdir(directory)).toEqual(['settings.json'])
  if (process.platform !== 'win32') {
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  }
  await Promise.all(writes)
})

it('does not acknowledge a failed save and lets a later save use the last committed approval', async () => {
  const directory = await setup()
  const file = join(directory, 'settings.json')
  await writeFile(file, JSON.stringify(approved))
  const settings = new CompanionSettings(file)
  await settings.flush()
  expect(settings.value).toMatchObject(approved)
  await rm(file)
  await mkdir(file)
  await expect(settings.update({ keep: false, fingerprint: undefined })).rejects.toThrow()
  expect(settings.value).toMatchObject(approved)
  expect(await readdir(directory)).toEqual(['settings.json'])
  await rm(file, { recursive: true })
  await settings.update({ scale: 1.5 })
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ ...approved, scale: 1.5 })
})

it('fails closed on an oversized file without overwriting it and can retry after repair', async () => {
  const directory = await setup()
  const file = join(directory, 'settings.json')
  const contents = JSON.stringify(approved) + ' '.repeat(4096)
  await writeFile(file, contents)
  const settings = new CompanionSettings(file)
  await settings.flush()
  expect(settings.approval.approved).toBe(false)
  await expect(settings.update({ scale: 1.1 })).rejects.toThrow()
  expect(await readFile(file, 'utf8')).toBe(contents)
  await writeFile(file, JSON.stringify(approved))
  await settings.update({ scale: 1.1 })
  expect(settings.value).toMatchObject({ ...approved, scale: 1.1 })
})

it.skipIf(process.platform === 'win32')('never loads consent from symbolic links', async () => {
  const directory = await setup()
  const target = join(directory, 'other.json')
  const file = join(directory, 'settings.json')
  await writeFile(target, JSON.stringify(approved))
  await symlink(target, file)
  const settings = new CompanionSettings(file)
  await settings.flush()
  expect(settings.failedToLoad).toBe(true)
  expect(settings.approval.approved).toBe(false)
})
