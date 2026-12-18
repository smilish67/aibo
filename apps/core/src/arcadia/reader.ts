import { Worker } from 'node:worker_threads'
import type { Note, Scope } from './files.ts'

type Pending = { resolve: (valid: boolean[]) => void; reject: (err: Error) => void }

// One I/O thread per Core process. Each locked transaction submits one bounded
// batch at a time. No file handles, content or verdicts survive a batch.
let reader: Worker | undefined
let sequence = 0
const pending = new Map<number, Pending>()

function start() {
  const worker = new Worker(new URL('./reader.mjs', import.meta.url), { execArgv: [] })
  worker.on('message', ({ id, valid }) => {
    pending.get(id)?.resolve(valid)
    pending.delete(id)
    if (!pending.size) worker.unref()
  })
  function stopped() {
    if (reader !== worker) return
    reader = undefined
    for (const job of pending.values()) job.reject(new Error('Evidence reader stopped'))
    pending.clear()
  }
  worker.once('error', stopped)
  worker.once('exit', stopped)
  return worker
}

export function readEvidence(parent: string, scope: Scope, notes: Note[]) {
  return new Promise<boolean[]>((resolve, reject) => {
    const worker = (reader ??= start())
    const id = ++sequence
    worker.postMessage({ id, parent, scope, notes })
    pending.set(id, { resolve, reject })
    worker.ref()
  })
}
