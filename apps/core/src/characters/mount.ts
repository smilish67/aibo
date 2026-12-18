import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fromBufferPromise } from 'yauzl'
import { z } from 'zod'
import { CharacterManifest, Slug } from '@aibo/protocol'
import { fail } from '../contract.ts'

const maxJsonBytes = 2 * 1024 * 1024
const contentTypes = new Map([
  ['.json', 'application/json'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.moc3', 'application/octet-stream'],
  ['.wav', 'audio/wav'],
  ['.mp3', 'audio/mpeg']
])
const runtimeNames = new Set([
  'pixi.min.js',
  'live2dcubismcore.min.js',
  'pixi-live2d-display-cubism4.min.js'
])
export const Handle = Slug.refine((v) => v !== 'runtime', 'Reserved handle')
export function relativeModel(m: CharacterManifest) {
  return m.live2d.modelJsonPath.slice(('/data/characters/' + m.handle + '/').length)
}
function safeParts(name: string) {
  return (
    name.length <= 512 &&
    name.split('/').every((p) => p !== '' && !p.startsWith('.') && !/[\\%?#:\x00-\x1f]/.test(p))
  )
}
export async function asset(root: string, name: string, runtime = false) {
  const type = runtime
    ? runtimeNames.has(name)
      ? 'text/javascript'
      : undefined
    : contentTypes.get(extname(name).toLowerCase())
  if (!type || !safeParts(name) || name === 'manifest.json') fail(404, 'asset_missing')
  const file = resolve(root, name)
  if (!(await realpath(file).catch(() => ''))?.startsWith(resolve(root) + sep))
    fail(404, 'asset_missing')
  const info = await stat(file)
  if (!info.isFile() || info.size < 1 || info.size > 128 * 1024 * 1024) fail(422, 'invalid_asset')
  return { file, info, type }
}
async function json(path: string) {
  if ((await stat(path)).size > maxJsonBytes) fail(422, 'manifest_too_large')
  return JSON.parse(await readFile(path, 'utf8')) as unknown
}

const Model = z.object({
  Version: z.literal(3),
  FileReferences: z.object({
    Moc: z.string().regex(/\.moc3$/i),
    Textures: z
      .array(z.string().regex(/\.(png|jpe?g|webp)$/i))
      .min(1)
      .max(32),
    Physics: z.string().optional(),
    Pose: z.string().optional(),
    DisplayInfo: z.string().optional(),
    UserData: z.string().optional(),
    Expressions: z.array(z.object({ File: z.string() })).optional(),
    Motions: z
      .record(z.string(), z.array(z.object({ File: z.string(), Sound: z.string().optional() })))
      .optional()
  })
})
export async function inspectMount(folder: string, handle?: string) {
  const exact = resolve(folder)
  if ((await realpath(exact)) !== exact) fail(422, 'unsafe_mount')
  const manifestPath = join(exact, 'manifest.json')
  if ((await lstat(manifestPath)).isSymbolicLink()) fail(422, 'unsafe_mount')
  const manifest = CharacterManifest.parse(await json(manifestPath))
  Handle.parse(manifest.handle)
  if (handle && handle !== manifest.handle) fail(422, 'handle_mismatch')
  const def = await asset(exact, relativeModel(manifest))
  const refs = Model.parse(await json(def.file)).FileReferences
  const list = [
    refs.Moc,
    ...refs.Textures,
    refs.Physics,
    refs.Pose,
    refs.DisplayInfo,
    refs.UserData,
    ...(refs.Expressions?.map((e) => e.File) ?? []),
    ...Object.values(refs.Motions ?? {}).flatMap((items) => items.flatMap((m) => [m.File, m.Sound]))
  ]
  if (list.length > 1000) fail(422, 'too_many_references')
  for (const entry of list) {
    if (entry === undefined) continue
    const part = await asset(dirname(def.file), entry)
    if (entry === refs.Moc) {
      const stream = createReadStream(part.file, { start: 0, end: 3 })
      let magic = ''
      for await (const buf of stream) magic += buf.toString('ascii')
      if (magic !== 'MOC3') fail(422, 'invalid_model')
    }
  }
  return manifest
}

// A character upload is data only. Executable scripts can only be mounted out of band.
export async function installZip(root: string, buffer: Buffer) {
  const staging = await mkdtemp(join(root, '.upload-'))
  try {
    const zip = await fromBufferPromise(buffer, { validateEntrySizes: true, strictFileNames: true })
    let total = 0
    try {
      if (zip.entryCount > 1200) fail(413, 'too_many_files')
      for await (const entry of zip.eachEntry()) {
        const name = entry.fileName
        const type = (entry.externalFileAttributes >>> 16) & 0xf000
        if (entry.isEncrypted() || ![0, 0x4000, 0x8000].includes(type)) fail(422, 'unsafe_archive_entry')
        if (name.endsWith('/')) continue
        total += entry.uncompressedSize
        if (total > 128 * 1024 * 1024) fail(413, 'archive_too_large')
        if (!safeParts(name) || !contentTypes.has(extname(name).toLowerCase()))
          fail(422, 'unsafe_archive_entry')
        const path = join(staging, name)
        await mkdir(dirname(path), { recursive: true })
        await pipeline(
          await zip.openReadStreamPromise(entry),
          createWriteStream(path, { flags: 'wx', mode: 0o600 })
        )
      }
    } finally {
      zip.close()
    }
    const manifest = await inspectMount(staging)
    const dest = join(root, manifest.handle)
    if (await lstat(dest).catch(() => null)) fail(409, 'mount_exists')
    await rename(staging, dest)
    return manifest
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode) throw e
    fail(422, 'invalid_archive')
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
