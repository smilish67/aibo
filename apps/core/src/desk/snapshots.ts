import { Worker } from 'node:worker_threads'
import type { FastifyInstance } from 'fastify'
import { language } from '@aibo/words'
import { fail, type Context } from '../contract.ts'
import { decoder } from './markdown.ts'

export const maxSnapshot = 8 * 1024 * 1024

/** What a card and the assistant see of a document. */
export const excerptSize = 8192

const readers = new WeakMap<object, ReturnType<typeof snapshotReader>>()

/** A saved document as Markdown. Undefined where no documents are installed. */
export const readSnapshot = (ctx: Context, snapshot: string, limit?: number) =>
  readers.get(ctx.app)?.(snapshot, limit)

/** One bounded decoder per Core, created lazily. A malformed save can
 * neither replace a previous revision nor occupy the main JS event loop.
 * Returns the start of the document as Markdown. */
export function snapshotReader(app: Pick<FastifyInstance, 'addHook'>) {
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
  function decode(data: Uint8Array, limit: number, speech: string) {
    if (closing) fail(503, 'document_service_closing')
    const current = (worker ??= new Worker(decoder, {
      execArgv: ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'],
      env: {},
      workerData: { operation: 'read-document' },
      resourceLimits: { maxOldGenerationSizeMb: 160, maxYoungGenerationSizeMb: 24 }
    }))
    return new Promise<string>((resolve, reject) => {
      let finished = false
      const timer = setTimeout(() => stop(), 4000)
      const stop = () => done(undefined, true)
      const answer = (markdown?: string) => done(markdown)
      function done(markdown: string | undefined, terminated = false) {
        if (finished) return
        finished = true
        clearTimeout(timer)
        current.off('message', answer)
        current.off('error', stop)
        current.off('exit', stop)
        if (terminated) {
          worker = undefined
          void current.terminate()
        }
        if (markdown !== undefined) resolve(markdown)
        else
          reject(
            Object.assign(Error('invalid_document_snapshot'), {
              statusCode: 400,
              code: 'invalid_document_snapshot'
            })
          )
      }
      current.once('message', answer)
      current.once('error', stop)
      current.once('exit', stop)
      current.postMessage({ data, limit, language: speech })
    })
  }
  const read = async (encoded: string, limit = excerptSize) => {
    if (encoded.length > 4 * Math.ceil(maxSnapshot / 3)) fail(413, 'document_too_large')
    if (pending >= 20 || bytes + encoded.length > maxSnapshot * 4) fail(503, 'document_service_busy')
    const raw = Buffer.from(encoded, 'base64')
    if (!raw.length || raw.toString('base64') !== encoded) fail(400, 'invalid_document_snapshot')
    if (raw.length > maxSnapshot) fail(413, 'document_too_large')
    pending++
    bytes += encoded.length
    const speech = language()
    const job = tail.then(() => decode(raw, limit, speech))
    tail = job.then(
      () => {},
      () => {}
    )
    try {
      return await job
    } finally {
      pending--
      bytes -= encoded.length
    }
  }
  readers.set(app, read)
  return read
}
