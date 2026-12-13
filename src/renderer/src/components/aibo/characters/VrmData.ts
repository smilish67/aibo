export const maxVrmBytes = 64 * 1024 * 1024
export type Fields = Record<string, unknown>

export function check(condition: unknown): asserts condition {
  if (!condition) {
    throw new Error('Invalid or unsupported VRM')
  }
}

function isObject(value: unknown): value is Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function fields(value: unknown): Fields {
  check(isObject(value))
  return value
}

export function list(value: unknown, max: number, min = 0): unknown[] {
  if (value === undefined && min === 0) {
    return []
  }
  check(Array.isArray(value) && value.length <= max && value.length >= min)
  return value
}

export function integer(n: unknown, upper: number, lower = 0) {
  check(typeof n === 'number' && Number.isSafeInteger(n) && n >= lower && n <= upper)
  return n
}

export function at<T>(values: T[], index: unknown): T {
  return values[integer(index, values.length - 1)]
}

const extensions = new Set([
  'VRM',
  'VRMC_vrm',
  'VRMC_materials_mtoon',
  'VRMC_materials_hdr_emissiveMultiplier',
  'VRMC_springBone',
  'VRMC_node_constraint',
  'VRMC_springBone_extended_collider',
  'VRMC_springBone_limit',
  'KHR_materials_unlit',
  'KHR_materials_emissive_strength',
  'KHR_texture_transform'
])

function walk(value: unknown, depth: number) {
  check(depth < 48)
  if (typeof value === 'string') {
    check(value.length <= 16384)
  }
  if (typeof value === 'number') {
    check(Number.isFinite(value))
  }
  if (!value || typeof value !== 'object') {
    return
  }
  if (Array.isArray(value)) {
    for (const child of value) {
      walk(child, depth + 1)
    }
    return
  }
  for (const [key, child] of Object.entries(fields(value))) {
    check(
      key.length <= 256 &&
        !Object.hasOwn(Object.prototype, key) &&
        !/^(?:prototype|length|uri|url|path|src)$/iu.test(key)
    )
    if (key === 'extensions') {
      check(Object.keys(fields(child)).every((name) => extensions.has(name)))
    }
    walk(child, depth + 1)
  }
}

export function container(buffer: ArrayBuffer) {
  check(buffer.byteLength >= 32 && buffer.byteLength <= maxVrmBytes)
  const view = new DataView(buffer)
  const word = (offset: number) => view.getUint32(offset, true)
  check(word(0) === 0x46546c67 && word(4) === 2 && word(8) === buffer.byteLength)
  const length = word(12)
  check(word(16) === 0x4e4f534a && length % 4 === 0 && length <= 4 * 1024 * 1024)
  const start = length + 28
  check(start < buffer.byteLength && word(start - 4) === 0x004e4942)
  const binary = word(start - 8)
  check(binary % 4 === 0 && start + binary === buffer.byteLength)
  const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buffer, 20, length))
  // Bound the number of allocated JSON values before materializing the tree.
  let tokens = 0
  for (const c of text) {
    if (c === '{' || c === '[' || c === ',') {
      check(++tokens <= 220000)
    }
  }
  const root = fields(JSON.parse(text))
  walk(root, 0)
  check(fields(root.asset).version === '2.0')
  const used = list(root.extensionsUsed, 24, 1)
  check(used.every((name) => typeof name === 'string' && extensions.has(name)))
  check(list(root.extensionsRequired, 24).every((name) => used.includes(name)))
  const storage = fields(list(root.buffers, 1, 1)[0])
  const size = integer(storage.byteLength, binary, Math.max(1, binary - 3))
  let total = 0
  const views = list(root.bufferViews, 8192, 1).map((entry) => {
    const row = fields(entry)
    check(row.buffer === 0)
    const offset = integer(row.byteOffset ?? 0, size)
    const bytes = integer(row.byteLength, size - offset, 1)
    total += bytes
    check(total <= maxVrmBytes)
    const stride = row.byteStride === undefined ? 0 : integer(row.byteStride, 252, 4)
    check(stride % 4 === 0)
    return { data: new DataView(buffer, start + offset, bytes), stride }
  })
  return { root, views }
}

export type Views = ReturnType<typeof container>['views']

function pixels(w: number, h: number) {
  check(w > 0 && h > 0 && w <= 4096 && h <= 4096)
  return w * h
}

function png(v: DataView) {
  check(v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a)
  check(v.getUint32(8) === 13 && v.getUint32(12) === 0x49484452 && v.getUint8(24) <= 8)
  const size = pixels(v.getUint32(16), v.getUint32(20))
  let image = false
  for (let p = 33; p + 12 <= v.byteLength;) {
    const type = v.getUint32(p + 4)
    const end = p + v.getUint32(p) + 12
    check(end <= v.byteLength && type !== 0x6163544c && type !== 0x49484452)
    if (type === 0x49444154) {
      image = true
    }
    if (type === 0x49454e44 && end === v.byteLength && image) {
      return size
    }
    p = end
  }
  throw new Error('Incomplete PNG')
}

function jpeg(v: DataView) {
  check(v.getUint16(0) === 0xffd8 && v.getUint16(v.byteLength - 2) === 0xffd9)
  let size = 0
  for (let p = 2; p < v.byteLength;) {
    check(v.getUint8(p++) === 0xff)
    while (v.getUint8(p) === 0xff) {
      p++
    }
    const type = v.getUint8(p++)
    const bytes = v.getUint16(p)
    check(bytes >= 2 && p + bytes <= v.byteLength)
    if (type === 0xda && size) {
      return size
    }
    if (type >= 0xc0 && type <= 0xcf && type !== 0xc4) {
      check(!size && (type === 0xc0 || type === 0xc2) && bytes >= 8 && v.getUint8(p + 2) === 8)
      size = pixels(v.getUint16(p + 5), v.getUint16(p + 3))
    }
    p += bytes
  }
  throw new Error('Incomplete JPEG')
}

export function textures(root: Fields, views: Views) {
  const limit = 32 * 1024 * 1024
  let total = 0
  let bytes = 0
  const images = list(root.images, 128).map((item) => {
    const image = fields(item)
    const { data, stride } = at(views, image.bufferView)
    bytes += data.byteLength
    check(
      bytes <= maxVrmBytes &&
        !stride &&
        (image.mimeType === 'image/png' || image.mimeType === 'image/jpeg')
    )
    const size = image.mimeType === 'image/png' ? png(data) : jpeg(data)
    total += size
    check(total <= limit)
    return size
  })
  const samplers = list(root.samplers, 128)
  total = 0
  return list(root.textures, 128).map((item) => {
    const texture = fields(item)
    if (texture.sampler !== undefined) {
      at(samplers, texture.sampler)
    }
    const size = at(images, texture.source)
    total += size
    check(total <= limit)
    return size
  })
}
