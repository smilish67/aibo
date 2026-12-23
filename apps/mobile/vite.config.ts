import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: '/mobile/',
  server: {
    host: '127.0.0.1',
    proxy: { '/api': { target: process.env.AIBO_MOBILE_CORE || 'http://127.0.0.1:4310', ws: true } }
  },
  build: { target: 'es2022' },
  optimizeDeps: { exclude: ['@aibo/canvas-bridge'] },
  plugins: [
    react(),
    {
      name: 'aibo-offline-shell',
      apply: 'build',
      enforce: 'post',
      // Only what the first screen needs is fetched ahead, and the words of the one language that is
      // set. Everything else is kept once it was used.
      generateBundle(_, bundle) {
        const first = new Set<string>()
        const books: Record<string, string> = {}
        const add = (name: string) => {
          const chunk = bundle[name]
          if (first.has(name) || !chunk) return
          first.add(name)
          if (chunk.type !== 'chunk') return
          for (const css of chunk.viteMetadata?.importedCss ?? []) add(css)
          for (const other of chunk.imports) add(other)
        }
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk' || !chunk.isEntry) continue
          add(chunk.fileName)
          // The entry itself only reads the words and then the app.
          for (const name of chunk.dynamicImports) {
            const next = bundle[name]
            const book =
              next?.type === 'chunk' && /words\/src\/(\w+)\.ts$/.exec(next.facadeModuleId ?? '')
            if (book) books[book[1]] = name
            else add(name)
          }
        }
        const files = ['./', 'icon-192.png', ...first]
        const source = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
        const id = createHash('sha256').update(files.join()).update(source).digest('hex').slice(0, 12)
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `const assets = ${JSON.stringify(files)}, books = ${JSON.stringify(books)}, shell = 'aibo-mobile-${id}'\n${source}`
        })
      }
    }
  ]
})
