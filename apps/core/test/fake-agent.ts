import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type Kind = 'agy' | 'codex'
/** Puts the stand-in first on the path, as the agents that are named, and turns the PC features on. */
export async function fakeAgent(root: string, ...named: Kind[]) {
  const bin = join(root, 'bin')
  await mkdir(bin, { recursive: true })
  const cli = JSON.stringify(join(import.meta.dirname, 'stand-in-aibo.cjs'))
  for (const agent of named.length ? named : ['agy'])
    await writeFile(join(bin, agent), `#!${process.execPath}\nrequire(${cli})\n`, { mode: 0o700 })
  const previous = process.env
  const home = previous.HOME
  // The home folder of the system is read past a replaced environment. Without
  // this the real agent of the developer would answer.
  previous.HOME = root
  process.env = {
    HOME: root,
    PATH: bin + ':/usr/bin:/bin',
    TMPDIR: root,
    AIBO_LANGUAGE: previous.AIBO_LANGUAGE,
    AIBO_DESKTOP_TOKEN: 'a'.repeat(64)
  }
  return () => {
    process.env = previous
    if (home === undefined) delete previous.HOME
    else previous.HOME = home
  }
}
