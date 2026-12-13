import {
  filePreviewForPath,
  type FilePreviewKind
} from '../../../../../shared/file-preview/file-preview-kind'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'

export type AreaFile = {
  id: string
  title: string
  kind: FilePreviewKind | 'text' | 'binary'
  size: number
  addedAt: number
}

// The area document can be shared with other views. Source paths stay private to this library.
export type StoredCopy = { blob: Blob; sourcePath?: string }

const storeName = 'copies'

function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('aibo-area-files', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

async function transact<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => T
): Promise<T> {
  const db = await openLibrary()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode)
      transaction.onabort = () => reject(transaction.error)
      try {
        const result = run(transaction.objectStore(storeName))
        transaction.oncomplete = () => resolve(result)
      } catch (error) {
        transaction.abort()
        reject(error)
      }
    })
  } finally {
    db.close()
  }
}

function localSource(file: File): string | undefined {
  const fs = typeof window !== 'undefined' && window.api?.fs
  try {
    if (fs && 'getPathForFile' in fs) {
      return fs.getPathForFile?.(file) || undefined
    }
  } catch {
    // Virtual files may expose bytes without a native path.
  }
  return undefined
}

async function classify(blob: Blob): Promise<AreaFile['kind']> {
  if (blob.type.startsWith('audio/')) {
    return 'audio'
  }
  if (blob.type.startsWith('video/')) {
    return 'video'
  }
  if (blob.type.startsWith('image/')) {
    return 'image'
  }
  if (blob.type === 'application/pdf') {
    return 'pdf'
  }
  const sample = await blob.slice(0, 8192).arrayBuffer()
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(sample, {
      stream: blob.size > sample.byteLength
    })
    return text.includes('\0') ? 'binary' : 'text'
  } catch {
    return 'binary'
  }
}

export async function importAreaFiles(areaId: string, files: File[]): Promise<AreaFile[]> {
  if (files.length === 0) {
    return []
  }
  const entries: { metadata: AreaFile; copy: StoredCopy }[] = []
  for (const file of files) {
    const title = file.name.split(/[/\\]/).pop()?.trim() || '이름 없는 파일'
    const sourcePath = localSource(file)
    try {
      // Materialize the bytes before committing, independent of the OS file and its lifetime.
      const bytes = await new Response(file.stream()).blob()
      if (bytes.size !== file.size) {
        throw new Error('파일의 일부만 읽었습니다.')
      }
      const reported = file.type.split(';', 1)[0].trim().toLowerCase()
      const recognized = /^(?:audio|image|video)\//.test(reported) || reported === 'application/pdf'
      const mime = recognized
        ? reported
        : (filePreviewForPath(title)?.mimeType ?? 'application/octet-stream')
      const blob = bytes.slice(0, bytes.size, mime)
      const metadata = {
        id: createNonSecureContextUuid(),
        title,
        size: blob.size,
        kind: await classify(blob),
        addedAt: Date.now()
      }
      entries.push({ metadata, copy: { blob, sourcePath } })
    } catch {
      throw new Error(`‘${title}’ 파일을 읽지 못했습니다. 폴더를 제외하고 파일을 다시 선택하세요.`)
    }
  }
  try {
    await transact('readwrite', (store) => {
      for (const { metadata, copy } of entries) {
        store.add(copy, [areaId, metadata.id])
      }
    })
  } catch (error) {
    throw new Error(
      error instanceof DOMException && error.name === 'QuotaExceededError'
        ? '저장 공간이 부족합니다. 공간을 확보한 뒤 다시 시도하세요.'
        : '파일을 보관하지 못했습니다. 저장 공간과 접근 권한을 확인하세요.'
    )
  }
  return entries.map(({ metadata }) => metadata)
}

export async function readCopy(areaId: string, id: string): Promise<StoredCopy> {
  const request = await transact('readonly', (store) => store.get([areaId, id]))
  const copy: StoredCopy | undefined = request.result
  if (!(copy?.blob instanceof Blob)) {
    throw new Error('이 영역에서 파일 사본을 찾지 못했습니다.')
  }
  return copy
}

export function removeCopy(areaId: string, id: string): Promise<void> {
  return transact('readwrite', (store) => {
    store.delete([areaId, id])
  })
}
