import type { FastifyInstance } from 'fastify'

// Some work goes on without anybody waiting for it, and some for minutes. It has to end with the app.

const lives = new WeakMap<object, AbortSignal>()

/** Called once, before anything is installed. */
export function startLife(app: FastifyInstance) {
  const over = new AbortController()
  lives.set(app, over.signal)
  app.addHook('preClose', async () => over.abort())
  app.addHook('onClose', async () => over.abort())
}
/** Aborted as soon as the app begins to close. */
export const lifeOf = ({ app }: { app: FastifyInstance }) => lives.get(app)
