import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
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
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  maxBuffer: 32 * 1024 * 1024
})
  .toString()
  .split('\0')
  .filter(Boolean)
for (const path of paths) assert(files.includes(path), 'Ignored contract file ' + path)
for (const file of files) {
  assert(
    !/\.moc3$|\.model3\.json$|cubism(core|sdk)|(^|\/)cubism[^/]*\/|(^|\/)\.env($|\.(?!example$))/i.test(
      file
    ),
    'Forbidden runtime content ' + file
  )
}
for (const [name, meta] of Object.entries(JSON.parse(readFileSync('package-lock.json')).packages)) {
  // npm installs some dependencies inside each block package. Their licenses
  // belong to those packages, not to the enclosing @blocksuite module.
  if (/(?:^|\/)node_modules\/@blocksuite\/[^/]+$/.test(name)) assert.equal(meta.license, 'MIT', name)
  assert(!/AGPL/i.test(meta.license ?? ''), 'AGPL dependency ' + name)
}
console.log(
  'Frozen contract verified:',
  paths.length,
  'files. No restricted package or asset paths found.'
)
