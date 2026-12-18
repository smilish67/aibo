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
  resolve: { alias: [{ find: /^zod$/, replacement: 'zod/v3' }] },
  logLevel: 'warn',
  build: {
    target: 'es2020',
    lib: { entry: 'engine/blocksuite.ts', formats: ['es'], fileName: () => 'blocksuite.js' },
    emptyOutDir: false
  }
})
