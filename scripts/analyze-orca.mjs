/** Inventory a clean checkout of the exact Orca parent. No project scripts are executed. */
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { posix, resolve, join, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const [, , original, target, graphFlag] = process.argv
if (!original || !target)
  throw Error('node scripts/analyze-orca.mjs <v1.4.304 checkout> <output folder> [--graph]')
const repo = fileURLToPath(new URL('../', import.meta.url))
const source = resolve(original)
const output = resolve(target)
const git = (...args) =>
  execFileSync('git', ['-C', source, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const commit = git('rev-parse', 'HEAD').trim()
if (commit !== '4bc25c26e6925c18d440acee96522eb1917e4468')
  throw Error('Expected the v1.4.304 parent')
if (git('status', '--porcelain', '--untracked-files=no').trim())
  throw Error('Expected an unmodified checkout')
const files = new Map()
for (const item of git('ls-tree', '-r', '-l', '-z', 'HEAD').split('\0')) {
  if (!item) continue
  const index = item.indexOf('\t')
  const [mode, type, sha, bytes] = item.slice(0, index).split(/\s+/)
  files.set(item.slice(index + 1), { mode, type, sha, bytes: Number(bytes) || 0 })
}
const group = (f) =>
  f.startsWith('src/')
    ? f.split('/').slice(0, 2).join('/')
    : f.includes('/')
      ? f.split('/')[0]
      : 'root'
const ignored =
  /(?:^|[./])(?:tests?|stories|fixtures?|__fixtures__|__mocks__|__tests__|test-support|spec|mock|__snapshots__)(?:[./]|$)/
const code = /\.[cm]?[jt]sx?$/
function localReference(f, ref) {
  let base
  if (ref.startsWith('.')) base = posix.join(posix.dirname(f), ref)
  else if (ref.startsWith('@/') || ref.startsWith('@renderer/'))
    base = 'src/renderer/src/' + ref.slice(ref.indexOf('/') + 1)
  else if (ref.startsWith('@shared/')) base = 'src/shared/' + ref.slice(8)
  else return
  if (files.has(base)) return base
  const stem = base.replace(/\.(?:mjs|js|cjs|jsx)$/, '')
  for (const suffix of [
    '.ts',
    '.tsx',
    '.mts',
    '.cts',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.d.ts',
    '/index.ts',
    '/index.tsx',
    '/index.js'
  ]) {
    if (files.has(stem + suffix)) return stem + suffix
  }
}
const groups = {},
  staticEdges = {},
  byFolder = {},
  adjacency = new Map()
let internalImports = 0
for (const [f, meta] of files) {
  const key = group(f)
  const stats = (groups[key] ??= {
    files: 0,
    bytes: 0,
    code: 0,
    sourceLines: 0,
    testFiles: 0,
    internalImports: 0
  })
  stats.files++
  stats.bytes += meta.bytes
  if (!code.test(f) || !meta.mode.startsWith('100')) continue
  if (ignored.test(f)) {
    stats.testFiles++
    continue
  }
  const contents = readFileSync(join(source, f), 'utf8')
  stats.code++
  stats.sourceLines += contents.split(/\r\n?|\n/).length - Number(contents.endsWith('\n'))
  const folder = f
    .split('/')
    .slice(0, f.startsWith('src/renderer/src/') ? 4 : 3)
    .join('/')
  byFolder[folder] = (byFolder[folder] || 0) + 1
  const edges = (staticEdges[key] ??= {})
  const direct = new Set()
  // Includes type imports, re-exports, literal dynamic imports and recognized require() calls.
  for (const { fileName } of ts.preProcessFile(contents, true, true).importedFiles) {
    const resolved = localReference(f, fileName)
    if (!resolved) continue
    direct.add(resolved)
    const other = group(resolved)
    edges[other] = (edges[other] || 0) + 1
    stats.internalImports++
    internalImports++
  }
  adjacency.set(f, [...direct].sort())
}
const entries = [
  'src/main/index.ts',
  'src/main/bots/bot-controller.ts',
  'src/main/runtime/orca-runtime.ts',
  'src/main/automations/automation-service.ts',
  'src/preload/index.ts',
  'src/renderer/src/App.tsx',
  'src/main/acp/transport/acp-json-rpc-peer.ts',
  'src/shared/bot-memory-lines.ts',
  'src/main/browser/cdp/snapshots/snapshot-ax-tree-walk.ts',
  'src/main/ipc/pets/pet-bundle.ts',
  'src/renderer/src/components/pet/sprite-animation-css.ts'
]
const reach = {}
for (const entry of entries) {
  if (!adjacency.has(entry)) throw Error('Missing ' + entry)
  const todo = [entry],
    seen = new Set()
  while (todo.length) {
    const node = todo.pop()
    if (seen.has(node)) continue
    seen.add(node)
    for (const ref of adjacency.get(node) ?? []) todo.push(ref)
  }
  reach[entry] = seen.size
}
const codeFolders = Object.fromEntries(
  Object.entries(byFolder)
    .filter(([name, count]) => name.startsWith('src/') && count >= 15)
    .sort((a, b) => b[1] - a[1])
)
const upstream = {
  ref: 'stablyai/orca@v1.4.304',
  commit,
  files: files.size,
  code: adjacency.size,
  internalImports,
  groups,
  staticEdges,
  codeFolders,
  reach
}
const reuse = { commit, identical: [], adapted: [], replacedEntry: [] }
function inspect(folder) {
  for (const file of readdirSync(join(repo, folder), { withFileTypes: true })) {
    const f = posix.join(folder, file.name)
    if (file.isDirectory()) inspect(f)
    if (!file.isFile() || !files.has(f)) continue
    const bytes = readFileSync(join(repo, f))
    const sha = createHash('sha1')
      .update('blob ' + bytes.length + '\0')
      .update(bytes)
      .digest('hex')
    if (files.get(f).sha === sha) reuse.identical.push(f)
    else if (['src/main/index.ts', 'src/preload/index.ts', 'src/renderer/index.html'].includes(f))
      reuse.replacedEntry.push(f)
    else reuse.adapted.push(f)
  }
}
inspect('src')
for (const value of Object.values(reuse)) if (Array.isArray(value)) value.sort()
mkdirSync(output, { recursive: true })
const save = (name, doc) => writeFileSync(join(output, name), JSON.stringify(doc, null, 2) + '\n')
save('orca-inventory.json', upstream)
save('orca-modules.json', reuse)
if (graphFlag === '--graph') save('orca-graph.json', Object.fromEntries(adjacency))
console.log('Tracked files', files.size, '· code', adjacency.size, '· references', internalImports)
console.log(reach)
console.log(
  'Retained',
  reuse.identical.length,
  '· changed',
  reuse.adapted,
  '· replaced entry points',
  reuse.replacedEntry.length
)
