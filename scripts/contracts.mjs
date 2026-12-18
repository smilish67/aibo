import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, sep } from 'node:path'
import assert from 'node:assert/strict'
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const walk = (path) =>
  statSync(path).isDirectory()
    ? readdirSync(path)
        .filter((k) => !['node_modules', 'dist', '.cache'].includes(k))
        .flatMap((k) => walk(join(path, k)))
    : [path]
const paths = [
  'docs/AIBO-HANDOVER-SPEC.md',
  'apps/core/src/contract.ts',
  'packages/protocol',
  'apps/core/db'
]
  .flatMap(walk)
  .map((file) => file.split(sep).join('/'))
  .sort()
const manifest = Object.fromEntries(paths.map((p) => [p, hash(p)]))
assert.equal(
  manifest['docs/AIBO-HANDOVER-SPEC.md'],
  '770ab8fbc984e485f9ec8df1a9b2864aa849cf169f40497d5dfc5403719a8e36'
)
const frozen = 'docs/contracts.lock.json'
if (process.argv.includes('--freeze'))
  writeFileSync(frozen, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
assert.deepEqual(
  manifest,
  JSON.parse(readFileSync(frozen, 'utf8')),
  'Contract has changed. Ask the coordinator to review it.'
)
// Source downloads contain the file manifest but no repository metadata.
// Never consult a surrounding repository if a user unpacked the zip into it.
const files = existsSync('.git')
  ? execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      maxBuffer: 32 * 1024 * 1024
    })
      .toString()
      .split('\0')
      .filter(Boolean)
  : readFileSync('deploy/source-files.txt', 'utf8').trim().split(/\r?\n/)
for (const path of paths) assert(files.includes(path), 'Ignored contract file ' + path)
for (const file of files) {
  assert(
    !/\.moc3$|\.model3\.json$|cubism(core|sdk)|(^|\/)cubism[^/]*\/|(^|\/)\.env($|\.(?!example$))/i.test(
      file
    ),
    'Forbidden runtime content ' + file
  )
}
// The combined program includes the community edition of Plane. Keep the
// original MIT grants intact and require review for any additional dependency.
const combined = new Set(['', 'apps/core', 'apps/desktop', 'packages/work-ui'])
const packages = JSON.parse(readFileSync('package-lock.json')).packages
for (const name of combined) {
  assert.equal(packages[name].license, 'AGPL-3.0-only', name)
  assert.equal(JSON.parse(readFileSync(join(name, 'package.json'))).license, 'AGPL-3.0-only')
}
for (const [name, meta] of Object.entries(packages)) {
  // npm installs some dependencies inside each block package. Their licenses
  // belong to those packages, not to the enclosing @blocksuite module.
  if (/(?:^|\/)node_modules\/@blocksuite\/[^/]+$/.test(name)) assert.equal(meta.license, 'MIT', name)
  if (/AGPL/i.test(meta.license ?? '')) assert(combined.has(name), 'Unreviewed dependency ' + name)
}
const notices = {
  LICENSE: '0a4acb10f33c93841a8eedac172152096383ceaf7eb5a0aa7e303951cf204c7e',
  'LICENSES/AFFiNE-LICENSE.txt': 'c107c8088fe42bce6def95d313cfe7b5984d3bb2c1608b67f855327da45f497b',
  'LICENSES/AFFiNE-MIT.txt': '1cdeca52d4f740361f103926144eb8b3f265975b2337d4e27b3313f72465897f',
  'LICENSES/Aibo-Orca-MIT.txt': '31f6673c0770665e90251e8a39fa5440b54f38ff392f95d2fb1685f21d96c922',
  'LICENSES/Buzz-App-Apache-2.0.txt': '108cb15997e51b75a8d18b0c1e2c52bd3879d051ab02118973387df1e4aab584',
  'LICENSES/Buzz-App-NOTICE.md': '3560f26e555c39345d8fed4411d170ef5a38c7e85883521450f87693afbfb1fd',
  'LICENSES/Plane-COPYRIGHT.txt': 'ad1bf05b64103bacbc72763e6e24b4a9e0f80fbaad12630935a67783258c8a0e',
  'LICENSES/Toeverything-Theme-MPL-2.0.txt':
    '81b2d1b5306fb6a9a9624cf94d455af1717272f564cbc91000f0a4783144c5f6'
}
for (const [file, expected] of Object.entries(notices))
  assert.equal(hash(file), expected, 'Check the original copyright and license in ' + file)
console.log(
  'Frozen contract verified:',
  paths.length,
  'files. No restricted package or asset paths found.'
)
