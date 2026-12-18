import { build } from 'vite'

// 0.22.4 exposes TypeScript sources whose field initializers rely on parameter
// properties. Vite's dev optimizer otherwise preserves native class fields and
// initializes ServiceResolver.container before ServiceResolver.provider.
await build({
  configFile: false,
  resolve: { alias: [{ find: /^zod$/, replacement: 'zod/v3' }] },
  logLevel: 'warn',
  build: {
    target: 'es2020',
    lib: { entry: 'engine/blocksuite.ts', formats: ['es'], fileName: () => 'blocksuite.js' },
    emptyOutDir: false
  }
})
