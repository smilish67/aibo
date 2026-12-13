import { readCopy, type AreaFile } from '../files/file-library'
import { maxVrmBytes, validateVrm } from './vrm-model'

const imageLimit = 12 * 1024 * 1024
export const accepts = '.vrm,.png,.jpg,.jpeg,.webp,.gif'
export const isModelFile = (file: AreaFile) => /\.(?:vrm|png|jpe?g|gif|webp)$/i.test(file.title)

export type Media = { kind: 'vrm' | 'image'; blob: Blob }

function imageMime(bytes: Uint8Array) {
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)) {
    return 'image/png'
  }
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    return 'image/jpeg'
  }
  const header = String.fromCharCode(...bytes.slice(0, 12))
  if (/^GIF8[79]a/.test(header)) {
    return 'image/gif'
  }
  if (header.startsWith('RIFF') && header.endsWith('WEBP')) {
    return 'image/webp'
  }
  throw new Error('Unsupported character file')
}

export async function inspectMedia(blob: Blob, name: string): Promise<Media> {
  if (!blob.size || blob.size > maxVrmBytes) {
    throw new Error('Invalid asset size')
  }
  if (/\.vrm$/i.test(name)) {
    validateVrm(await blob.arrayBuffer())
    return { kind: 'vrm', blob }
  }
  if (!/\.(png|jpe?g|gif|webp)$/i.test(name) || blob.size > imageLimit) {
    throw new Error('Unsupported image')
  }
  const mime = imageMime(new Uint8Array(await blob.slice(0, 12).arrayBuffer()))
  const copy = blob.slice(0, blob.size, mime)
  const bitmap = await createImageBitmap(copy)
  const pixels = bitmap.width * bitmap.height
  bitmap.close()
  if (pixels > 16 * 1024 * 1024) {
    throw new Error('Image too large')
  }
  return { kind: 'image', blob: copy }
}

export async function readMedia(areaId: string, file: AreaFile) {
  const { blob } = await readCopy(areaId, file.id)
  if (blob.size !== file.size) {
    throw new Error('Asset changed')
  }
  return inspectMedia(blob, file.title)
}
