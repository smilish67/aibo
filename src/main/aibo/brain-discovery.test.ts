import { createHash } from 'node:crypto'
import { link, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as fs from '../filesystem/asar-transparent-fs'
import { discoverBrainProposals as list, resolveBrainProposal as resolve } from './brain-discovery'

const empty = { items: [], skipped: 0, truncated: false }
const unavailable = /^brain_discovery_unavailable$/
const suffix = '.aibo-brain.json'
const raw = (id: string) =>
  JSON.stringify({ format: 'aibo.brain', version: 1, id, name: 'Agent', protocol: 'acp-stdio' })
const hash = (text: string) => createHash('sha256').update(text).digest('hex')

async function fixture() {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'aibo-discovery-')))
  onTestFinished(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, '.aibo', 'brain-proposals')
  const file = (name: string) => join(dir, name + suffix)
  return { home, dir, file }
}

it('distinguishes missing and empty directories from redirects and denied access', async () => {
  const { home, dir } = await fixture()
  expect(await list(home)).toEqual(empty)
  await mkdir(dir, { recursive: true })
  expect(await list(home)).toEqual(empty)
  const denied = Object.assign(new Error(dir), { code: 'EACCES' })
  const spy = vi.spyOn(fs, 'lstatBigInt').mockRejectedValueOnce(denied)
  onTestFinished(() => spy.mockRestore())
  await expect(list(home)).rejects.toThrow(unavailable)
  const moved = join(home, 'moved')
  await rename(dir, moved)
  await symlink(moved, dir, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(list(home)).rejects.toThrow(unavailable)
  await expect(list('../home')).rejects.toThrow(unavailable)
  await expect(resolve(home, '../fake')).resolves.toBeUndefined()
})

it('handles a home under an aliased parent but rejects an alias of the home itself', async () => {
  const { home } = await fixture()
  const parent = join(home, 'parent')
  const actual = join(parent, 'user')
  const alias = join(home, 'alias')
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  await mkdir(actual, { recursive: true })
  await symlink(parent, alias, type)
  expect(await list(join(alias, 'user') + sep)).toEqual(empty)
  await expect(list(alias + sep)).rejects.toThrow(unavailable)
})

it('lists only bounded original bytes and rechecks the digest independently of names', async () => {
  const { home, dir, file } = await fixture()
  await mkdir(dir, { recursive: true })
  const text = raw('org.agent').padEnd(4096)
  const digest = hash(text)
  await writeFile(file('private'), text)
  await writeFile(file('large'), raw('org.large').padEnd(4097))
  await writeFile(file('invalid'), raw('org.bad').replace('{', '{"id":"org.extra",'))
  await writeFile(join(dir, 'ignored.json'), raw('org.ignored'))
  await mkdir(file('dir'))
  await writeFile(join(file('dir'), `inner${suffix}`), raw('org.inner'))
  const other = join(home, 'outside')
  await writeFile(other, raw('org.other'))
  await link(other, file('hard'))
  if (process.platform !== 'win32') {
    await symlink(join(dir, 'ignored.json'), file('symbolic'))
  }
  expect(await list(home)).toStrictEqual({
    items: [{ id: 'org.agent', name: 'Agent', digest }],
    skipped: process.platform === 'win32' ? 4 : 5,
    truncated: false
  })
  await rename(file('private'), file('new'))
  expect(await resolve(home, digest)).toStrictEqual(new TextEncoder().encode(text))
  await writeFile(file('new'), text.trim())
  expect(await resolve(home, digest)).toBeUndefined()
})

it('removes all ambiguous IDs before sorting and limits resolution to visible rows', async () => {
  const { home, dir, file } = await fixture()
  await mkdir(dir, { recursive: true })
  for (let i = 33; i >= 0; i--) {
    await writeFile(file(String(33 - i)), raw(`org.a${String(i).padStart(2, '0')}`))
  }
  await writeFile(file('last'), `${raw('org.a00')}\n`)
  const result = await list(home)
  expect(result.skipped).toBe(2)
  expect(result.truncated).toBe(true)
  expect(result.items).toHaveLength(32)
  expect(result.items[0].id).toBe('org.a01')
  expect(result.items[31].id).toBe('org.a32')
  expect(await resolve(home, hash(raw('org.a00')))).toBeUndefined()
  expect(await resolve(home, hash(raw('org.a33')))).toBeUndefined()
  await writeFile(file('copy'), raw('org.a01'))
  expect(await resolve(home, result.items[0].digest)).toBeUndefined()
  for (let i = 0; i < 93; i++) {
    await writeFile(join(dir, String(i)), '')
  }
  expect(await list(home)).toEqual({ ...empty, truncated: true })
  expect(await resolve(home, result.items[1].digest)).toBeUndefined()
})

it.each(['rewrite', 'replacement'])('rejects a same-size %s between reads', async (change) => {
  const { home, dir, file } = await fixture()
  await mkdir(dir, { recursive: true })
  await writeFile(file('sample'), raw('org.first'))
  const open = fs.open
  const spy = vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
    const handle = await open(...args)
    if (String(args[0]).endsWith(suffix)) {
      const read = handle.read.bind(handle)
      Object.assign(handle, {
        async read(buffer: Buffer, offset: number, length: number, position: number) {
          const result = await read(buffer, offset, length, position)
          Object.assign(handle, { read })
          if (change === 'replacement') {
            await rename(file('sample'), join(home, 'retired'))
          }
          await writeFile(file('sample'), raw('org.other'))
          return result
        }
      })
    }
    return handle
  })
  onTestFinished(() => spy.mockRestore())
  await expect(list(home)).rejects.toThrow(unavailable)
  expect(await fs.readUtf8File(file('sample'))).toBe(raw('org.other'))
})
