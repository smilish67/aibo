import { mkdir, readdir, symlink } from 'node:fs/promises'
import { join } from 'node:path'

const agents = new Set(['agy', 'claude', 'codex', 'copilot', 'gemini', 'opencode', 'orca'])
/** The programs of the system without any agent, as a path. An app under test takes whatever agent it
 * finds, so one that is installed for everybody on this PC would answer in place of a stand-in. */
export async function systemWithoutAgents(home) {
  const bin = join(home, 'system-bin')
  await mkdir(bin, { recursive: true })
  for (const name of await readdir('/usr/bin'))
    if (!agents.has(name)) await symlink(join('/usr/bin', name), join(bin, name))
  return bin
}
