import { open, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'
import { fail } from '../contract.ts'
import { git } from './host.ts'

/** Lines that differ from the last commit, from `git diff -U0`. */
export function changed(patch: string) {
  const lines: [number, number][] = []
  for (const m of patch.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    const count = m[2] === undefined ? 1 : Number(m[2])
    if (count) lines.push([Number(m[1]), Number(m[1]) + count - 1])
  }
  return lines
}
/**
 * Read one text file of an open work folder. Never anything outside it. Whoever watches a file
 * names the version they have, and gets no more than that back while it is the same.
 */
export async function source(host: string, folder: string, path: string, known?: string) {
  const root = await realpath(folder).catch(() => fail(404, 'folder_missing'))
  const file = await realpath(join(root, path)).catch(() => fail(404, 'file_missing'))
  const near = relative(root, file)
  if (!near || near.startsWith('..') || isAbsolute(near)) fail(404, 'file_missing')
  const handle = await open(file, 'r').catch(() => fail(404, 'file_missing'))
  try {
    const info = await handle.stat()
    if (!info.isFile()) fail(404, 'file_missing')
    // A commit can change the line marks without touching the open file.
    const head = await git(host, folder, ['rev-parse', '--verify', 'HEAD']).catch(() => '')
    const version = [info.mtimeMs, info.size, head.trim().slice(0, 40)].join('-')
    if (version === known) return { path: near, version, same: true }
    if (info.size > 1024 * 1024) return { path: near, version, large: true }
    const data = await handle.readFile()
    if (data.subarray(0, 8000).includes(0)) return { path: near, version, binary: true }
    const patch = await git(host, folder, [
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '-U0',
      'HEAD',
      '--',
      near.replaceAll('\\', '/')
    ]).catch(() => '')
    return { path: near, version, text: data.toString('utf8'), changed: changed(patch) }
  } finally {
    await handle.close()
  }
}
