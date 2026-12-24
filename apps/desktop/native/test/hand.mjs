// Linux: run npm run test:hand in apps/desktop/native. The checks themselves are in hand-app.cjs,
// which Electron runs on a screen nobody sees.
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const electron = createRequire(import.meta.url)('electron')

test('Aibo’s hand reads and uses pages of every kind', { timeout: 110_000 }, async (t) => {
  const flags = ['--ozone-platform=x11', '--disable-gpu', '--no-proxy-server']
  const run = promisify(execFile)(
    'xvfb-run',
    ['-a', '-s', '-screen 0 1440x900x24', electron, ...flags, join(import.meta.dirname, 'hand-app.cjs')],
    { signal: t.signal }
  )
  // Every check says for itself how it went. One that failed ends the program with an error.
  const { stdout } = await run.catch((error) => {
    throw Error(error.stdout || error.message)
  })
  t.diagnostic(stdout.trim())
})
