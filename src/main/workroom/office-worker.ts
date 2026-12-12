import { parentPort, workerData } from 'node:worker_threads'
import { officeText } from './office'
import { ROOM_TEXT_LIMIT } from '../../shared/workroom'

// Dedicated entry point. No file paths, Electron handles or document-provided executable code.
if (!parentPort) throw Error('문서 읽기 전용 작업이 필요해요.')
try {
  const { extension, bytes } = workerData
  const answer = officeText(
    extension,
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  )
  if (answer.text.length > ROOM_TEXT_LIMIT) {
    answer.text = answer.text.slice(0, ROOM_TEXT_LIMIT + 2)
    delete answer.table
  }
  parentPort.postMessage({ answer })
} catch (error) {
  const message =
    error instanceof Error && /[가-힣]/.test(error.message)
      ? error.message
      : '문서를 읽지 못했어요.'
  parentPort.postMessage({ error: message })
}
