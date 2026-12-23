import { execFileSync } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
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

// Both browser checks compile the phone app into a folder of their own.
export async function buildField(tmp: string) {
  const vite = join(process.cwd(), 'node_modules/vite/bin/vite.js')
  const dist = join(tmp, 'apps/mobile/dist')
  execFileSync(
    process.execPath,
    [vite, 'build', '--logLevel', 'error', '--outDir', dist, '--emptyOutDir'],
    { cwd: 'apps/mobile', stdio: 'inherit' }
  )
}
