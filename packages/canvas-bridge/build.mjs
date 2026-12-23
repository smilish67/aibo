import { adapt } from './editor/upstream.mjs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
// A runtime-only install has neither Vite nor a renderer to compile. The
// explicit build still needs the development toolchain, also in production.
if (
  process.env.npm_lifecycle_event === 'prepare' &&
  (process.env.npm_config_omit?.split(/\s+/).includes('dev') || process.env.NODE_ENV === 'production')
)
  process.exit(0)
const { build } = await import('vite')

// 0.22.4 exposes TypeScript sources whose field initializers rely on parameter
// properties. Vite's dev optimizer otherwise preserves native class fields and
// initializes ServiceResolver.container before ServiceResolver.provider.
await build({
  configFile: false,
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  esbuild: { target: 'es2022', supported: { decorators: false, 'class-field': false } },
  resolve: {
    alias: [
      { find: '#aibo-attachments', replacement: resolve('editor/attachments.ts') },
      { find: '#aibo-connector-snap', replacement: resolve('editor/connector-snap.ts') },
      { find: '#aibo-locale', replacement: resolve('editor/locale.ts') },
      { find: '#aibo-url', replacement: resolve('editor/url.ts') },
      { find: /^zod$/, replacement: 'zod/v3' },
      { find: '#blocksuite', replacement: resolve('engine/blocksuite.ts') }
    ]
  },
  plugins: [
    {
      name: 'aibo-blocksuite',
      enforce: 'pre',
      transform(code, id) {
        // Its menus open beside the document, so its own fonts would show there. The app's instead.
        if (id.endsWith('/@toeverything/theme/dist/index.js')) {
          const fonts = code
            .replace(/(\bfont(?:Sans)?Family): `[^`]*`/g, "$1: 'var(--words)'")
            .replace(/(\bfont(?:Mono|Code)Family): `[^`]*`/g, "$1: 'var(--mono)'")
          if (fonts.split('var(--').length - code.split('var(--').length !== 8)
            throw Error('The fonts of the AFFiNE theme changed')
          return fonts
        }
        if (!id.includes('/@blocksuite/')) return
        const adapted = adapt(code, id)
        if (adapted) return adapted
        // Supply the published .css.ts modules with stable scopes for the
        // bundled vanilla-extract browser adapter. No filesystem paths in output.
        if (id.includes('/@blocksuite/') && id.endsWith('.css.ts')) {
          const path = id.slice(id.lastIndexOf('@blocksuite/'))
          return `import {setFileScope, endFileScope} from '@vanilla-extract/css/fileScope'
          setFileScope(${JSON.stringify(path)})
          ${code}
          endFileScope()`
        }
        // Build-time adaptations, 2026-12-18. BlockSuite contributors, MIT.
        // https://unpkg.com/@blocksuite/affine-block-note@0.22.4/src/components/edgeless-note-mask.ts
        // Browser text metrics must not generate undo entries or echo remote updates.
        if (id.endsWith('/@blocksuite/affine-block-note/src/components/edgeless-note-mask.ts'))
          return code.replace(
            "this.model.pop('xywh');",
            "this.model.store.doc.spaceDoc.transact(() => this.model.pop('xywh'), 'aibo:layout');"
          )
        // https://unpkg.com/@blocksuite/std@0.22.4/src/effects.ts
        // The board may have registered this same constructor first.
        if (id.endsWith('/@blocksuite/std/src/effects.ts'))
          return code.replace(
            "customElements.define('editor-host'",
            "if (!customElements.get('editor-host')) customElements.define('editor-host'"
          )
        // https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/adapters/utils/fetch.ts
        // https://unpkg.com/@blocksuite/affine-block-attachment@0.22.4/src/adapters/notion-html.ts
        // Never dereference a pasted address, including same-origin paths.
        if (id.endsWith('/@blocksuite/affine-shared/src/adapters/utils/fetch.ts'))
          return code.replace(
            /  try \{[^]*?\n\};/,
            String.raw`  const match = /^data:(image\/(?:png|webp|gif|avif|jpeg));base64,(.+)$/i.exec(url)
          if (!match) return null
          try {
            const bytes = Uint8Array.from(atob(match[2]), ch => ch.charCodeAt(0))
            return new Response(bytes,{headers:{'Content-Type':match[1]}})
          } catch {
            return null
          }
        };`
          )
        // https://unpkg.com/@blocksuite/affine-block-image@0.22.4/src/adapters/utils.ts
        if (id.endsWith('/@blocksuite/affine-block-image/src/adapters/utils.ts'))
          return code.replace(
            '  walkerContext\n    .openNode(',
            '  if (!blobId) return;\n  walkerContext\n    .openNode('
          )
        if (id.endsWith('/@blocksuite/affine-block-attachment/src/adapters/notion-html.ts'))
          return code.replace('const res = await fetch(', 'const res = await FetchUtils.fetchImage(')
      }
    }
  ],
  logLevel: 'warn',
  build: {
    target: 'es2020',
    lib: {
      entry: { blocksuite: 'engine/blocksuite.ts', editor: 'editor/index.ts' },
      formats: ['es'],
      fileName: (_, name) => name + '.js'
    },
    // One language for the editor and the page around it, so not a copy of its own.
    rollupOptions: { external: ['@aibo/words'] },
    emptyOutDir: true
  }
})
await writeFile(
  'dist/editor.d.ts',
  "export declare const mount: import('../src/document-types.ts').MountDocument\n"
)
