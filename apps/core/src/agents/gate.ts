import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { worktreeDestination } from '../desktop/host.ts'

// The agent CLI runs every command without asking when the user's own settings
// say so. This folder, passed to our session only, makes it ask Aibo first. The
// user's settings and project files stay untouched. A plain echo works the same
// in every shell and needs no runtime.
const hooks = JSON.stringify({
  'aibo-gate': {
    PreToolUse: [
      {
        matcher: 'run_command',
        hooks: [{ type: 'command', command: 'echo {"decision":"force_ask"}', timeout: 10 }]
      }
    ]
  }
})
const quoted = JSON.stringify({
  'aibo-gate': {
    PreToolUse: [
      {
        matcher: 'run_command',
        hooks: [{ type: 'command', command: `echo '{"decision":"force_ask"}'`, timeout: 10 }]
      }
    ]
  }
})
export async function gateFolder(dataRoot: string, host: string) {
  const native = process.platform === 'win32' && host === 'local'
  const root = join(dataRoot, 'agent-gate', native ? 'windows' : 'posix')
  const dir = join(root, '.agents')
  const file = join(dir, 'hooks.json')
  const content = native ? hooks : quoted
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if ((await readFile(file, 'utf8').catch(() => '')) !== content) {
    const tmp = file + '.' + randomUUID()
    await writeFile(tmp, content, { mode: 0o600 })
    await rename(tmp, file)
  }
  return worktreeDestination(host, root)
}
