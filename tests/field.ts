import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { cp, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { TestContext } from 'node:test'

// node:test runs after hooks in registration order. Disconnect the real
// browser before draining HTTP/WebSocket clients and deleting the data root.
export function fieldCleanup(t: TestContext, tmp: string) {
  type Resource = { close(): Promise<void> }
  const active: { browser?: Resource; server?: Resource } = {}
  t.after(() => active.browser?.close())
  t.after(() => active.server?.close())
  t.after(() => rm(tmp, { recursive: true, force: true }))
  return active
}

// Both browser checks compile the same candidate and current shared packages.
// A source ZIP has no .git directory. The explicit prepare:field command
// fetches only the pinned mobile workspace for this case.
export async function buildField(tmp: string) {
  const commit = readFileSync('deploy/mobile-candidate.txt', 'utf8').trim()
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Invalid mobile revision')
  const prepared = 'tests/field-candidate'
  const folder = join(tmp, 'apps/mobile')
  const source = existsSync('apps/mobile/src/main.tsx')
    ? 'apps/mobile'
    : existsSync(prepared + '/revision.txt') &&
        readFileSync(prepared + '/revision.txt', 'utf8').trim() === commit
      ? prepared + '/apps/mobile'
      : undefined
  if (source) {
    await cp(source, folder, {
      recursive: true,
      filter: (path) => !['dist', 'node_modules'].includes(basename(path))
    })
  } else {
    const archive = execFileSync('git', ['archive', commit, 'apps/mobile'], {
      maxBuffer: 8 * 1024 * 1024
    })
    execFileSync('tar', ['-xf', '-', '-C', tmp], { input: archive })
  }
  execFileSync(
    process.execPath,
    [join(process.cwd(), 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error'],
    { cwd: folder, stdio: 'inherit' }
  )
}
