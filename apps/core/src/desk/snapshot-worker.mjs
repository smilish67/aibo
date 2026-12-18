// Yjs v1 decoding belongs off the request thread. It does not need access
// to any database, editor scripts, credentials or mounted character files.
import { parentPort } from 'node:worker_threads'
import * as Y from 'yjs'

parentPort.on('message', (bytes) => {
  const doc = new Y.Doc({ gc: false })
  let ok = false
  try {
    Y.applyUpdate(doc, bytes)
    // A delta requiring a missing ancestor is not a recoverable save point.
    ok = doc.share.size > 0 && !doc.store.pendingStructs && !doc.store.pendingDs
  } catch {
    ok = false
  } finally {
    doc.destroy()
  }
  parentPort.postMessage(ok)
})
