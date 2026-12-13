import { createHash } from 'node:crypto'
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import {
  inspectBrainExecutable,
  isBrainExecutableHeader,
  isBrainExecutablePath,
  verifyBrainExecutable
} from './brain-executable'

const unavailable = /^brain_executable_unavailable$/
const changed = /^brain_executable_changed$/

// Inert synthetic bytes for file inspection only. No fixture is launched.
function peHeader() {
  const bytes = Buffer.alloc(512)
  bytes.write('MZ')
  bytes.writeUInt32LE(128, 60)
  bytes.write('PE', 128)
  bytes.writeUInt16LE(0x0002, 128 + 22)
  bytes.writeUInt16LE(0x020b, 128 + 24)
  return bytes
}

async function sample() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'aibo-brain-')))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const bin = join(root, 'sample programs')
  const name = process.platform === 'win32' ? 'brain.exe' : 'brain'
  const path = join(bin, name)
  await mkdir(bin)
  const prefix =
    process.platform === 'win32' ? peHeader() : Buffer.from('#!/not-installed/fixture\n')
  const bytes = Buffer.concat([prefix, Buffer.alloc(300_000, 0x61)])
  await writeFile(path, bytes, { mode: 0o700 })
  return { root, path, bin, name, bytes }
}

it('admits literal local Windows executables and refuses device, share, stream and alias paths', () => {
  expect(isBrainExecutablePath('C:\\Program Files\\Aibo\\agent.EXE', 'win32')).toBe(true)
  expect(isBrainExecutablePath('D:/apps/example.exe', 'win32')).toBe(true)
  for (const path of [
    'agent.exe',
    'C:agent.exe',
    '\\agent.exe',
    'file:///C:/app.exe',
    '\\\\server\\share\\app.exe',
    '//server/share/app.exe',
    '\\\\?\\C:\\app.exe',
    '\\\\.\\pipe\\agent.exe',
    '\\\\wsl.localhost\\Linux\\a.exe',
    'C:\\agent.cmd',
    'C:\\agent.bat',
    'C:\\agent.exe --arg',
    'C:\\a.exe:other.exe',
    'C:\\agent.exe.',
    'C:\\.exe',
    'C:\\folder.\\a.exe',
    'C:\\AUX .txt\\file.exe',
    'C:\\conout$.exe',
    'C:\\COM1.exe',
    'C:\\LPT².exe',
    'C:\\a\\..\\b.exe',
    'C:\\folder\\\\agent.exe',
    'C:\\app.asar\\a.exe',
    'C:\\program\u202efile.exe'
  ]) {
    expect(isBrainExecutablePath(path, 'win32'), path).toBe(false)
  }
})

it('requires a single absolute POSIX path without control characters or virtual files', () => {
  for (const platform of ['linux', 'darwin'] as const) {
    expect(isBrainExecutablePath('/opt/내 도구/agent', platform)).toBe(true)
    for (const path of [
      undefined,
      {},
      'agent',
      '~/bin/agent',
      '$HOME/agent',
      'file:///tmp/agent',
      '/dev/null',
      '/proc/self/fd/5',
      '/sys/devices/test',
      '/net/server/agent',
      '//server/share/tool',
      '/a/../tool',
      '/a/./tool',
      '/a//b',
      '/opt/agent/',
      '/tmp/name\0other',
      '/tmp/app\ncmd',
      '/tmp/app.asar/tool',
      '/tmp/\\share\\a'
    ]) {
      expect(isBrainExecutablePath(path, platform)).toBe(false)
    }
  }
})

it('rejects renamed text, invalid header offsets, DLLs and ambiguous interpreter lines', () => {
  expect(isBrainExecutableHeader(peHeader(), 'win32')).toBe(true)
  const invalid = peHeader()
  invalid.writeUInt32LE(0xffffffff, 60)
  const dll = peHeader()
  dll.writeUInt16LE(0x2002, 128 + 22)
  for (const bytes of [invalid, dll, Buffer.from('MZ'), Buffer.from('plain text')]) {
    expect(isBrainExecutableHeader(bytes, 'win32')).toBe(false)
  }
  for (const text of [
    'plain text',
    '#!relative\n',
    '#!/\n',
    '#!/bin/test\r\n',
    '#!/bin/test\0\n'
  ]) {
    expect(isBrainExecutableHeader(Buffer.from(text), 'linux')).toBe(false)
  }
  const elf = Buffer.alloc(64)
  elf.set([0x7f, 0x45, 0x4c, 0x46, 2, 1])
  elf.writeUInt16LE(3, 16)
  expect(isBrainExecutableHeader(elf, 'linux')).toBe(true)
  const mach = Buffer.alloc(32)
  mach.writeUInt32LE(0xfeedfacf)
  mach.writeUInt32LE(2, 12)
  expect(isBrainExecutableHeader(mach, 'darwin')).toBe(true)
})

it('binds approval to the full digest, file identity and exact selected path', async () => {
  const { root, path, bytes, name } = await sample()
  const approved = await inspectBrainExecutable(path)
  expect(approved.path).toBe(path)
  expect(approved.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
  expect(approved.identity).toMatch(/^[a-f0-9]{64}$/u)
  const stored = JSON.parse(JSON.stringify(approved))
  expect(await verifyBrainExecutable(path, stored)).toEqual(approved)
  const other = join(root, name)
  await writeFile(other, bytes, { mode: 0o700 })
  await expect(verifyBrainExecutable(other, approved)).rejects.toThrow(changed)
  const wrong = '0'.repeat(64)
  await expect(verifyBrainExecutable(path, { ...approved, sha256: wrong })).rejects.toThrow(changed)
  await expect(verifyBrainExecutable(path, { ...approved, identity: wrong })).rejects.toThrow(
    changed
  )
  bytes[bytes.length - 1] = 0x62
  await writeFile(path, bytes)
  await expect(verifyBrainExecutable(path, approved)).rejects.toThrow(changed)
})

it('requires fresh consent even when an identical replacement has the same SHA-256', async () => {
  const { root, path, bytes } = await sample()
  const approved = await inspectBrainExecutable(path)
  await rename(path, join(root, 'retired'))
  await expect(verifyBrainExecutable(path, approved)).rejects.toThrow(unavailable)
  await writeFile(path, bytes, { mode: 0o700 })
  expect((await inspectBrainExecutable(path)).sha256).toBe(approved.sha256)
  await expect(verifyBrainExecutable(path, approved)).rejects.toThrow(changed)
})

it('refuses directories, hard-linked files and a redirected parent before reading content', async () => {
  const { root, bin, path, name } = await sample()
  const directory = join(root, 'folder.exe')
  await mkdir(directory)
  await expect(inspectBrainExecutable(directory)).rejects.toThrow(unavailable)
  const alias = join(root, 'alias')
  await symlink(bin, alias, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(inspectBrainExecutable(join(alias, name))).rejects.toThrow(unavailable)
  await link(path, join(root, name))
  await expect(inspectBrainExecutable(path)).rejects.toThrow(unavailable)
})

it.skipIf(process.platform === 'win32')(
  'refuses symlinks and loss of POSIX execute permission',
  async () => {
    const { root, path } = await sample()
    const alias = join(root, 'link')
    await symlink(path, alias)
    await expect(inspectBrainExecutable(alias)).rejects.toThrow(unavailable)
    const approved = await inspectBrainExecutable(path)
    await chmod(path, 0o600)
    await expect(verifyBrainExecutable(path, approved)).rejects.toThrow(unavailable)
  }
)
