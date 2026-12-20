// Electron utility process. Observe the real entry point before it registers any routes.
const { randomBytes } = require('node:crypto')
const { channel } = require('node:diagnostics_channel')

async function boot() {
  // Fail before the import rather than using any normal Core defaults.
  const { HOST, PORT, DATA_ROOT, DATABASE_URL } = process.env
  if (
    !process.parentPort ||
    HOST !== '127.0.0.1' ||
    !/^\d+$/.test(PORT) ||
    Number(PORT) === 4310 ||
    !DATA_ROOT ||
    DATABASE_URL !== 'sqlite:' + require('node:path').join(DATA_ROOT, 'aibo.sqlite')
  )
    throw Error()
  const key = randomBytes(32).toString('hex')
  // Generated here, never configured by a project or delivered to page JS.
  process.env.AIBO_DESKTOP_TOKEN = key
  const init = channel('fastify.initialization')
  let app
  function guard({ fastify }) {
    app = fastify
    app.addHook('onRequest', async (req, reply) => {
      if (
        req.headers['x-aibo-local'] !== key ||
        req.headers.host !== '127.0.0.1:' + app.server.address()?.port
      )
        return reply.code(403).send()
      delete req.headers['x-aibo-local']
    })
    app.addHook('onSend', async (_req, reply, body) => {
      const policy = reply.getHeader('Content-Security-Policy')
      if (policy)
        reply.header(
          'Content-Security-Policy',
          policy.replace('frame-src https: http:', "frame-src 'none'")
        )
      return body
    })
  }
  init.subscribe(guard)
  await import('./apps/core/src/main.js')
  init.unsubscribe(guard)
  const { address, port } = app.server.address()
  if (address !== '127.0.0.1' || port === 4310) throw Error()
  const headers = { host: address + ':' + port, 'x-aibo-local': key }
  const health = await app.inject({ url: '/health', headers })
  const denied = await app.inject({ url: '/health', headers: { host: headers.host } })
  if (health.statusCode !== 200 || health.json().database !== 'sqlite' || denied.statusCode !== 403)
    throw Error()
  process.parentPort.once('message', async ({ data }) => {
    if (data === 'close') {
      // All renderer windows have gone away. A Chromium preconnect (or a
      // partial HTTP request) may never reach Fastify's idle connection list.
      // Let normal handlers finish first, then bound the wait for sockets
      // while still running Fastify's close hooks, including SQLite.
      const drain = setTimeout(() => app.server.closeAllConnections(), 1000)
      await app.close()
      clearTimeout(drain)
      process.exit(0)
    }
  })
  process.parentPort.postMessage({ port, key })
}

boot().catch(() => process.exit(7))
