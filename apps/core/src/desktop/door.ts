import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Duplex } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { tr } from '@aibo/words'

// The phone's own way into the app on this PC. It is a second address on this computer that only
// Tailscale Serve hands requests to. Serve says whose device a request comes from, and takes such
// claims away from what the device itself sends. A request from here is told apart by the object
// itself, never by anything it says, so no other program can pass for it with a header.
export type Allowed = { host: string; login: string }
const entered = new WeakMap<IncomingMessage, { origin: string; from: string }>()

/** Where a request of the phone came from, or nothing for a request of this PC. */
export const viaPhone = (raw: IncomingMessage) => entered.get(raw)

export function door(app: FastifyInstance, allowed: () => Allowed | undefined) {
  let server: Server | undefined
  const lines = new Set<Duplex>()
  function admit(req: IncomingMessage) {
    const who = allowed()
    if (!who || req.headers.host !== who.host || req.headers['tailscale-user-login'] !== who.login)
      return false
    const from = String(req.headers['x-forwarded-for'] ?? '').slice(0, 64)
    entered.set(req, { origin: 'https://' + who.host, from })
    return true
  }
  return {
    async open(port: number) {
      if (server) return port
      const next = createServer((req, res) => {
        if (admit(req)) return app.routing(req, res)
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        res.end(tr("This can't be opened on this device."))
      })
      next.on('upgrade', (req, socket, head) => {
        if (!admit(req)) return socket.destroy()
        lines.add(socket)
        socket.once('close', () => lines.delete(socket))
        app.server.emit('upgrade', req, socket, head)
      })
      await new Promise<void>((resolve, reject) => {
        next.once('error', reject)
        next.listen(port, '127.0.0.1', () => {
          next.off('error', reject)
          resolve()
        })
      })
      server = next
      return (next.address() as { port: number }).port
    },
    /** Whoever is still allowed comes back by itself. */
    cut() {
      server?.closeAllConnections()
      for (const line of lines) line.destroy()
    },
    async close() {
      const old = server
      server = undefined
      if (!old) return
      const done = new Promise((resolve) => old.close(resolve))
      old.closeAllConnections()
      for (const line of lines) line.destroy()
      await done
    }
  }
}
export type Door = ReturnType<typeof door>
