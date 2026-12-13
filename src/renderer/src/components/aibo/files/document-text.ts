import { readCopy, type AreaFile } from './file-library'

export type Reading =
  | { state: 'read'; text: string }
  | { state: 'unsupported' | 'unreadable' | 'limit' | 'missing' }

const officeTypes = new Set(['docx', 'hwpx', 'pptx', 'xlsx'])
const maxBytes = 8 * 1024 * 1024
const maxText = 64_000

export async function documentText(file: AreaFile, blob: Blob): Promise<Reading> {
  if (blob.size !== file.size || !blob.size) {
    return { state: 'unreadable' }
  }
  if (blob.size > maxBytes) {
    return { state: 'limit' }
  }
  const extension = file.title.toLowerCase().split('.').at(-1) ?? ''
  try {
    let text: string
    if (file.kind === 'pdf' || extension === 'pdf') {
      const { pdfText } = await import('./pdf-text')
      text = await pdfText(blob)
    } else if (officeTypes.has(extension)) {
      const { officeText } = await import('./office-text')
      text = await officeText(blob, extension)
    } else if (file.kind === 'text') {
      if (blob.size > 4 * maxText) {
        return { state: 'limit' }
      }
      text = new TextDecoder('utf-8', { fatal: true }).decode(await blob.arrayBuffer())
    } else {
      return { state: 'unsupported' }
    }
    if (text.length > maxText) {
      return { state: 'limit' }
    }
    text = text.replace(/\r\n?/gu, '\n').trim()
    if (!text || /[\p{Cc}]/u.test(text.replace(/[\n\t]/gu, ''))) {
      return { state: 'unreadable' }
    }
    return { state: 'read', text }
  } catch (error) {
    return { state: error instanceof Error && error.message === 'limit' ? 'limit' : 'unreadable' }
  }
}

export async function readDocument(areaId: string, file: AreaFile): Promise<Reading> {
  try {
    const copy = await readCopy(areaId, file.id)
    return await documentText(file, copy.blob)
  } catch {
    return { state: 'missing' }
  }
}
