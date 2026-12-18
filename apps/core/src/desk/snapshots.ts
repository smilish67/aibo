import { Worker } from 'node:worker_threads'
import type { FastifyInstance } from 'fastify'
import { fail } from '../contract.ts'

export const maxSnapshot = 8 * 1024 * 1024

/** One bounded decoder per Core, created lazily. A malformed save can
 * neither replace a previous revision nor occupy the main JS event loop. */
export function snapshotValidator(app: FastifyInstance) {
  let worker: Worker | undefined
  let pending = 0
  let bytes = 0
  let tail = Promise.resolve()
  let closing = false
  app.addHook('onClose', async () => {
    closing = true
    await tail
    await worker?.terminate()
  })
  function decode(data: Uint8Array) {
    if (closing) fail(503, 'document_service_closing')
    const current = (worker ??= new Worker(new URL('./snapshot-worker.mjs', import.meta.url), {
      execArgv: [],
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 24 }
    }))
    return new Promise<void>((resolve, reject) => {
      let finished = false
      const timer = setTimeout(() => stop(), 4000)
      const stop = () => done(false, true)
      function done(valid: boolean, terminated = false) {
        if (finished) return
        finished = true
        clearTimeout(timer)
        current.off('message', done)
        current.off('error', stop)
        current.off('exit', stop)
        if (terminated) {
          worker = undefined
          void current.terminate()
        }
        if (valid) resolve()
        else
          reject(
            Object.assign(Error('invalid_document_snapshot'), {
              statusCode: 400,
              code: 'invalid_document_snapshot'
            })
          )
      }
      current.once('message', done)
      current.once('error', stop)
      current.once('exit', stop)
      current.postMessage(data)
    })
  }
  return async (encoded: string) => {
    if (encoded.length > 4 * Math.ceil(maxSnapshot / 3)) fail(413, 'document_too_large')
    if (pending >= 20 || bytes + encoded.length > maxSnapshot * 4) fail(503, 'document_service_busy')
    const raw = Buffer.from(encoded, 'base64')
    if (!raw.length || raw.toString('base64') !== encoded) fail(400, 'invalid_document_snapshot')
    if (raw.length > maxSnapshot) fail(413, 'document_too_large')
    pending++
    bytes += encoded.length
    const job = tail.then(() => decode(raw))
    tail = job.catch(() => {})
    try {
      await job
    } finally {
      pending--
      bytes -= encoded.length
    }
  }
}
