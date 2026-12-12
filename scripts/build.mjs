import { context, build } from 'esbuild'
import { mkdir, copyFile, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeCredits } from './credits.mjs'
const require = createRequire(import.meta.url)
const dev = process.argv.includes('--watch')
await rm('out', { force: true, recursive: true })
await mkdir('out/renderer', { recursive: true })
await copyFile('src/renderer/index.html', 'out/renderer/index.html')
for (const [file, name] of [
  ['src/renderer/src/hearing/capture.worklet.js', 'capture.worklet.js'],
  ['brand/aibo.png', 'aibo.png'],
  ['brand/aibo.ico', 'aibo.ico']
])
  if (existsSync(file)) await copyFile(file, 'out/renderer/' + name)
const common = {
  bundle: true,
  logLevel: 'warning',
  metafile: true,
  legalComments: 'eof',
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  define: { 'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production') }
}
const config = [
  {
    platform: 'node',
    entryPoints: {
      index: 'src/main/index.ts',
      'workroom-office': 'src/main/workroom/office-worker.ts',
      'connector-schema': 'src/main/connectors/schema-worker.ts'
    },
    format: 'cjs',
    target: 'node22',
    external: ['electron', 'pdfjs-dist', 'pdfjs-dist/*', '@napi-rs/canvas', '@napi-rs/canvas-*'],
    outdir: 'out/main',
    outExtension: { '.js': '.cjs' }
  },
  {
    platform: 'node',
    entryPoints: ['src/preload/index.ts'],
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    outfile: 'out/preload/index.cjs'
  },
  {
    platform: 'browser',
    entryPoints: { app: 'src/renderer/src/index.tsx' },
    jsx: 'automatic',
    format: 'esm',
    target: 'chrome135',
    splitting: true,
    assetNames: 'media/[name]-[hash]',
    chunkNames: 'chunks/[name]-[hash]',
    loader: { '.woff2': 'file', '.woff': 'file', '.svg': 'file' },
    outdir: 'out/renderer'
  }
]
if (dev) {
  const contexts = await Promise.all(config.map((opts) => context({ ...common, ...opts })))
  await Promise.all(contexts.map((ctx) => ctx.rebuild()))
  await Promise.all(contexts.map((ctx) => ctx.watch()))
  const proc = spawn(require('electron'), ['.'], { stdio: 'inherit' })
  proc.on('exit', async (code) => {
    await Promise.all(contexts.map((ctx) => ctx.dispose()))
    process.exitCode = code ?? 0
  })
} else {
  const outputs = await Promise.all(config.map((opts) => build({ ...common, ...opts })))
  const inputs = new Set(outputs.flatMap((o) => Object.keys(o.metafile.inputs)))
  await writeCredits(inputs)
  await writeFile('out/modules.json', JSON.stringify([...inputs].sort(), null, 2) + '\n')
  console.log('Aibo built · ' + inputs.size + ' modules')
}
