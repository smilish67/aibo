import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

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
      generateBundle(_, bundle) {
        const files = [
          './',
          'aibo.svg',
          'manifest.webmanifest',
          ...Object.keys(bundle).filter((f) => f.startsWith('assets/'))
        ]
        const source = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
        const id = createHash('sha256').update(files.join()).update(source).digest('hex').slice(0, 12)
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source:
            'const assets=' + JSON.stringify(files) + ', cacheName="aibo-mobile-' + id + '"\n' + source
        })
      }
    }
  ]
})
