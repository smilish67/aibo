import { getDocument, PDFWorker, VerbosityLevel, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'

const maxText = 64_000

async function extract(pdf: PDFDocumentProxy): Promise<string> {
  if (pdf.numPages > 40) {
    throw new Error('limit')
  }
  const { info } = await pdf.getMetadata()
  if (!pdf.numPages || ('EncryptFilterName' in info && info.EncryptFilterName)) {
    throw new Error('unreadable')
  }

  let result = ''
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const stream: ReadableStream<TextContent> = page.streamTextContent()
    const reader = stream.getReader()
    let text = ''
    if (i > 1) {
      result += '\n\n'
    }
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        for (const item of value.items) {
          if ('str' in item) {
            text += item.str
            if (item.hasEOL) {
              text += '\n'
            }
            if (result.length + text.length > maxText) {
              throw new Error('limit')
            }
          }
        }
      }
    } finally {
      reader.releaseLock()
      page.cleanup()
    }
    // Never compare a subset when a scanned page yielded only a page number.
    text = text.trim()
    if (
      !/[\p{L}\p{N}]/u.test(text) ||
      /^(?:page\s*)?[-–— ]*\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?[-–— ]*$/iu.test(text) ||
      /[\uFFFD\p{Co}\p{Cs}\p{Cc}]/u.test(text.replace(/[\n\t]/gu, ''))
    ) {
      throw new Error('unreadable')
    }
    result += text
  }
  return result
}

async function readBytes(data: Uint8Array<ArrayBuffer>, worker: PDFWorker): Promise<string> {
  // Only request text from the local bytes. No scripting, rendering or remote resource URLs.
  const task = getDocument({
    data,
    worker,
    stopAtErrors: true,
    useWorkerFetch: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    enableXfa: false
  })
  try {
    return await extract(await task.promise)
  } finally {
    await task.destroy()
  }
}

export async function pdfText(blob: Blob): Promise<string> {
  if (blob.size > 8 * 1024 * 1024) {
    throw new Error('limit')
  }
  let port: Worker | undefined
  let worker: PDFWorker | undefined
  let wrapper: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const data = new Uint8Array(await blob.arrayBuffer())
    const decoder = new TextDecoder()
    if (
      !decoder.decode(data.subarray(0, 5)).startsWith('%PDF-') ||
      !decoder.decode(data.subarray(-1024)).includes('%%EOF')
    ) {
      throw new Error('unreadable')
    }
    // Keep the viewer's global worker settings untouched. An owned port lets us stop
    // even a stalled parser without PDF.js falling back to parsing on the UI thread.
    const url = new URL(workerUrl, document.baseURI)
    if (url.protocol === 'file:') {
      const source = new Blob([`import ${JSON.stringify(url.href)}`], { type: 'text/javascript' })
      wrapper = URL.createObjectURL(source)
    }
    port = new Worker(wrapper ?? url, { type: 'module' })
    worker = PDFWorker.create({ port, verbosity: VerbosityLevel.ERRORS })
    const failed = Promise.withResolvers<never>()
    timer = setTimeout(() => failed.reject(new Error('limit')), 15_000)
    const reject = () => failed.reject(new Error('unreadable'))
    port.onerror = reject
    port.onmessageerror = reject
    return await Promise.race([readBytes(data, worker), failed.promise])
  } catch (error) {
    throw new Error(error instanceof Error && error.message === 'limit' ? 'limit' : 'unreadable')
  } finally {
    clearTimeout(timer)
    port?.terminate()
    worker?.destroy()
    if (wrapper) {
      URL.revokeObjectURL(wrapper)
    }
  }
}
