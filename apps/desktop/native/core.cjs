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
  const pcWelcome = {}
  // Terminals live in the window's process. Core reaches them over the same private channel.
  // The first message there says who Core is, so anything else waits for it.
  let early = []
  const pcTerminals = {
    // Only Windows lets the app into the windows of other programs (programs.cjs).
    programs: process.platform === 'win32',
    send(terminals) {
      if (early) early.push(terminals)
      else process.parentPort.postMessage({ terminals })
    },
    receive() {}
  }
  const proof = randomBytes(32).toString('hex')
  const key = randomBytes(32).toString('hex')
  // Generated here, never configured by a project or delivered to page JS.
  process.env.AIBO_DESKTOP_TOKEN = key
  const init = channel('fastify.initialization')
  let app
  function guard({ fastify }) {
    app = fastify
    app.decorate('pcWelcome', pcWelcome)
    app.decorate('pcTerminals', pcTerminals)
    app.addHook('onRequest', async (req, reply) => {
      // Core's own door for the person's phone has looked at this request already.
      if (app.hasDecorator('viaPhone') && app.viaPhone(req.raw)) {
        delete req.headers['x-aibo-local']
        return
      }
      // Aibo's own agent is a program of its own and has no key to this window. Its one
      // route takes nothing but the token of a running conversation, never from a page.
      const agent = req.url === '/api/companion/tools' && !req.headers.origin
      if (
        (req.headers['x-aibo-local'] !== key && !agent) ||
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
          policy.replace("frame-src 'self' https: http:", "frame-src 'self'")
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
  // The ordinary enclosure key is sent on every renderer request. Keep
  // welcome on a separate authenticated parent channel, off HTTP entirely.
  function receive({ data }) {
    process.parentPort.once('message', receive)
    void handle(data).catch(() => process.exit(7))
  }
  async function handle(data) {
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
    if (data?.proof !== proof) return
    if (data.terminals) return pcTerminals.receive(data.terminals)
    if (!Number.isSafeInteger(data.id)) return
    const result = await pcWelcome.run(data.action).catch(() => ({ state: 'error' }))
    process.parentPort.postMessage({ id: data.id, ...result })
  }
  process.parentPort.once('message', receive)
  process.parentPort.postMessage({ port, key, proof })
  for (const terminals of early) process.parentPort.postMessage({ terminals })
  early = undefined
}

boot().catch(() => process.exit(7))
