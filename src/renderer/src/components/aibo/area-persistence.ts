// The profile owns the documents. Neither a repository path nor a checkout is their key.
type Entry = { key: string; revision: number; value: unknown }

export class DocumentConflict extends Error {}

export function readEntry(raw: unknown): Entry {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('key' in raw) ||
    typeof raw.key !== 'string' ||
    !('revision' in raw) ||
    typeof raw.revision !== 'number' ||
    !Number.isSafeInteger(raw.revision) ||
    raw.revision < 1 ||
    !('value' in raw)
  ) {
    throw new Error('작업 영역의 저장 형식을 읽을 수 없습니다.')
  }
  return { key: raw.key, revision: raw.revision, value: raw.value }
}

export function nextRevision(raw: unknown, expected: number): number {
  const current = raw === undefined ? 0 : readEntry(raw).revision
  if (current !== expected) {
    throw new DocumentConflict(
      '다른 창에서 먼저 변경했습니다. 이 창의 변경본을 저장한 뒤 최신본을 불러오세요.'
    )
  }
  return current + 1
}

function database(profile: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(`aibo-workspace-documents:${profile}`, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('documents', { keyPath: 'key' })
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
    open.onblocked = () => reject(new Error('다른 창이 작업 영역의 업데이트를 기다리고 있습니다.'))
  })
}

export async function readDocuments(profile: string): Promise<Entry[]> {
  const db = await database(profile)
  try {
    return await new Promise<Entry[]>((resolve, reject) => {
      const transaction = db.transaction('documents')
      const request = transaction.objectStore('documents').getAll()
      transaction.oncomplete = () => {
        try {
          resolve(request.result.map(readEntry))
        } catch (error) {
          reject(error)
        }
      }
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

export async function saveDocument(
  profile: string,
  key: string,
  value: unknown,
  expected: number
): Promise<number> {
  const db = await database(profile)
  try {
    return await new Promise<number>((resolve, reject) => {
      const transaction = db.transaction('documents', 'readwrite')
      const store = transaction.objectStore('documents')
      const request = store.get(key)
      request.onsuccess = () => {
        try {
          const revision = nextRevision(request.result, expected)
          store.put({ key, value, revision })
        } catch (error) {
          transaction.abort()
          reject(error)
        }
      }
      transaction.onabort = () => reject(transaction.error)
      transaction.oncomplete = () => resolve(expected + 1)
    })
  } finally {
    db.close()
  }
}
