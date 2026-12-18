import { parentPort } from 'node:worker_threads'
import { tsImport } from 'tsx/esm/api'

// Workers start with their own loader. Only the fixed local validator runs here.
const { verifyBatch } = await tsImport('./patterns.ts', import.meta.url)
parentPort.on('message', async ({ id, parent, scope, notes }) => {
  const valid = await verifyBatch(parent, scope, notes)
  parentPort.postMessage({ id, valid })
})
