export type ColleagueFolderKey = { profileId: string; areaId: string; personId: string }
export type ColleagueFolderInput = ColleagueFolderKey &
  (
    | { action: 'prepare' | 'reveal' }
    | { action: 'copy'; files: { name: string; bytes: Uint8Array }[] }
  )
export type ColleagueFolderResult = { folder: string; copies: string[] }

export const folderBatchLimit = 32 * 1024 * 1024
export const folderFileLimit = 16

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    value.trim() === value &&
    value !== '.' &&
    value !== '..' &&
    !/[/\\\p{Cc}]/u.test(value)
  )
}

// Both sides of IPC accept only selected bytes, never a source path or a destination.
export function parseColleagueFolderInput(value: unknown): ColleagueFolderInput | undefined {
  if (!record(value)) {
    return
  }
  const { action, profileId, areaId, personId, files } = value
  if (!identifier(profileId) || !identifier(areaId) || !identifier(personId)) {
    return
  }
  if (action === 'prepare' || action === 'reveal') {
    return Object.keys(value).length === 4 ? { action, profileId, areaId, personId } : undefined
  }
  if (
    action !== 'copy' ||
    Object.keys(value).length !== 5 ||
    !Array.isArray(files) ||
    !files.length ||
    files.length > folderFileLimit
  ) {
    return
  }
  const selected: { name: string; bytes: Uint8Array }[] = []
  let total = 0
  for (const file of files) {
    if (!record(file) || Object.keys(file).length !== 2) {
      return
    }
    const { name, bytes } = file
    if (
      typeof name !== 'string' ||
      name.length > 1024 ||
      !name.trim() ||
      !(bytes instanceof Uint8Array) ||
      !(bytes.buffer instanceof ArrayBuffer)
    ) {
      return
    }
    total += bytes.byteLength
    if (total > folderBatchLimit) {
      return
    }
    // A subarray's backing store can include unrelated bytes and exceed the IPC limit.
    selected.push({
      name,
      bytes: bytes.buffer.byteLength === bytes.byteLength ? bytes : new Uint8Array(bytes)
    })
  }
  return { action, profileId, areaId, personId, files: selected }
}
