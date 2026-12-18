// Run only at build time against a disposable npm install. The utility process
// needs plain ESM, including its worker threads, without a host-platform loader.
import { readFileSync, writeFileSync, renameSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import ts from 'typescript'

const root = process.argv[2]
assert.equal(readFileSync(join(root, '.aibo-staging'), 'utf8'), 'local')
for (const folder of ['apps/core', 'packages/protocol', 'packages/adapters']) {
  const dir = join(root, folder)
  for (const name of readdirSync(dir, { recursive: true })) {
    if (!name.endsWith('.ts') || name.split(/[\\/]/).includes('node_modules')) continue
    const file = join(dir, name)
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: name,
      compilerOptions: {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ESNext,
        rewriteRelativeImportExtensions: true
      }
    })
    writeFileSync(file.slice(0, -3) + '.js', outputText)
    rmSync(file)
  }
}

// Replace the Arcadia worker's explicit TS loader with its compiled import.
const reader = join(root, 'apps/core/src/arcadia/reader.mjs')
const worker = readFileSync(reader, 'utf8')
const loader = "import { tsImport } from 'tsx/esm/api'"
const load = "const { verifyBatch } = await tsImport('./patterns.ts', import.meta.url)"
assert(worker.includes(loader) && worker.includes(load))
writeFileSync(
  reader,
  worker.replace(loader, "import { verifyBatch } from './patterns.js'").replace(load, '')
)

// Zip extraction on Windows must not depend on workspace junctions.
const protocol = join(root, 'packages/protocol')
const manifest = join(protocol, 'package.json')
const pkg = JSON.parse(readFileSync(manifest))
assert.equal(pkg.exports, './src/index.ts')
pkg.exports = './src/index.js'
writeFileSync(manifest, JSON.stringify(pkg))
const dest = join(root, 'node_modules/@aibo/protocol')
rmSync(dest)
renameSync(protocol, dest)
