export const folderCategories = [
  'documents',
  'tables',
  'images',
  'audio',
  'video',
  'archives',
  'code',
  'other'
] as const
export type FolderCategory = (typeof folderCategories)[number]

type FolderFile = { name: string; bytes: Uint8Array; category?: FolderCategory }
export type ColleagueFolderKey = { profileId: string; areaId: string; personId: string }
export type ColleagueFolderInput = ColleagueFolderKey &
  ({ action: 'prepare' | 'reveal' } | { action: 'copy'; files: FolderFile[] })
export type ColleagueFolderResult = { folder: string; copies: string[] }

export const folderBatchLimit = 32 * 1024 * 1024
export const folderFileLimit = 16

const extensions: Record<FolderCategory, readonly string[]> = {
  documents: 'hwp hwpx pdf doc docx odt rtf txt md pages ppt pptx pps ppsx odp key show'.split(' '),
  tables: 'csv tsv xls xlsx xlsm xlsb ods numbers cell'.split(' '),
  images: 'png jpg jpeg gif webp heic heif avif svg bmp tif tiff ico'.split(' '),
  audio: 'mp3 wav m4a aac ogg oga opus flac aif aiff wma'.split(' '),
  video: 'mp4 m4v mov webm avi mkv mpg mpeg wmv ogv'.split(' '),
  archives: 'zip 7z rar tar gz tgz bz2 xz zst'.split(' '),
  code: 'js jsx mjs cjs ts tsx py java c h cpp hpp cs go rs rb php swift kt sh sql html css json xml yaml yml'.split(
    ' '
  ),
  other: []
}

export function isFolderCategory(value: unknown): value is FolderCategory {
  return typeof value === 'string' && Object.hasOwn(extensions, value)
}

function leaf(name: string): boolean {
  return name !== '.' && name !== '..' && !/[/\\\p{Cc}]/u.test(name) && !/^[a-z]:/i.test(name)
}

export function folderExtension(name: string): string | undefined {
  const normalized = name.normalize('NFKC')
  const dot = normalized.lastIndexOf('.')
  if (dot <= 0 || !leaf(normalized)) {
    return
  }
  const extension = normalized.slice(dot + 1).toLowerCase()
  return /^[a-z0-9]{1,16}$/u.test(extension) ? extension : undefined
}

export function suggestFolderCategory(name: string): FolderCategory {
  const extension = folderExtension(name)
  if (!extension) {
    return 'other'
  }
  return folderCategories.find((category) => extensions[category].includes(extension)) ?? 'other'
}

function ownField(value: object, key: PropertyKey): unknown {
  const field = Object.getOwnPropertyDescriptor(value, key)
  return field?.enumerable && Object.hasOwn(field, 'value') ? field.value : undefined
}

function record(
  value: unknown,
  required: string[],
  optional: string
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== null && prototype !== Object.prototype) {
    return false
  }
  const fields = optional in value ? [...required, optional] : required
  return (
    Reflect.ownKeys(value).length === fields.length &&
    fields.every((key) => ownField(value, key) !== undefined)
  )
}

function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    value.trim() === value &&
    leaf(value.normalize('NFKC'))
  )
}

function selectedBytes(value: unknown, remaining: number): Uint8Array | undefined {
  if (
    !(value instanceof Uint8Array) ||
    Reflect.get(Uint8Array.prototype, Symbol.toStringTag, value) !== 'Uint8Array'
  ) {
    return
  }
  // Read the actual view bounds even if an input shadows byteLength or buffer.
  const buffer: unknown = Reflect.get(Uint8Array.prototype, 'buffer', value)
  const length: number = Reflect.get(Uint8Array.prototype, 'byteLength', value)
  if (!(buffer instanceof ArrayBuffer) || buffer.detached || length > remaining) {
    return
  }
  // Never send a subarray's unrelated backing bytes or a view that can grow after validation.
  try {
    const whole = new Uint8Array(buffer)
    return !buffer.resizable && whole.byteLength === length ? whole : new Uint8Array(value)
  } catch {
    // A resizable buffer may have shrunk past the view.
    return undefined
  }
}

// Both sides of IPC accept only selected bytes, never a source path or a destination.
export function parseColleagueFolderInput(value: unknown): ColleagueFolderInput | undefined {
  if (!record(value, ['action', 'profileId', 'areaId', 'personId'], 'files')) {
    return
  }
  const { action, profileId, areaId, personId, files } = value
  if (!identifier(profileId) || !identifier(areaId) || !identifier(personId)) {
    return
  }
  if (action === 'prepare' || action === 'reveal') {
    return 'files' in value ? undefined : { action, profileId, areaId, personId }
  }
  if (
    action !== 'copy' ||
    !Array.isArray(files) ||
    !files.length ||
    files.length > folderFileLimit ||
    Object.getPrototypeOf(files) !== Array.prototype ||
    Reflect.ownKeys(files).length !== files.length + 1
  ) {
    return
  }
  const selected: FolderFile[] = []
  let total = 0
  for (let index = 0; index < files.length; index++) {
    const file = ownField(files, index)
    if (!record(file, ['name', 'bytes'], 'category')) {
      return
    }
    const { name, category } = file
    const categorized = Object.hasOwn(file, 'category')
    if (
      (index > 0 && categorized !== Object.hasOwn(selected[0], 'category')) ||
      typeof name !== 'string' ||
      name.length > 1024 ||
      !name.trim()
    ) {
      return
    }
    const bytes = selectedBytes(file.bytes, folderBatchLimit - total)
    if (!bytes) {
      return
    }
    total += bytes.byteLength
    if (categorized) {
      if (!isFolderCategory(category) || !leaf(name.normalize('NFKC'))) {
        return
      }
      selected.push({ name, bytes, category })
    } else {
      // Legacy titles are sanitized by the existing copyName in the main process.
      selected.push({ name, bytes })
    }
  }
  return { action, profileId, areaId, personId, files: selected }
}
