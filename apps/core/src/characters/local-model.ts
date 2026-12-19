import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import {
  constants,
  lstat,
  mkdir,
  mkdtemp,
  open,
  opendir,
  realpath,
  rename,
  rm,
  writeFile,
  type FileHandle
} from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { CharacterManifest, type Emotion } from '@aibo/protocol'
import { fail } from '../contract.ts'
import { inspectMount } from './mount.ts'

const entrySuffix = /\.model3\.json$/i
const maxBytes = 128 * 1024 * 1024
const maxDefinition = 2 * 1024 * 1024
const definition = z.object({
  Version: z.literal(3),
  FileReferences: z.strictObject({
    Moc: z.string().regex(/\.moc3$/i),
    Textures: z
      .array(z.string().regex(/\.(png|jpe?g|webp)$/i))
      .min(1)
      .max(32),
    Physics: z
      .string()
      .regex(/\.json$/i)
      .optional(),
    Pose: z
      .string()
      .regex(/\.pose3\.json$/i)
      .optional(),
    DisplayInfo: z
      .string()
      .regex(/\.json$/i)
      .optional(),
    UserData: z
      .string()
      .regex(/\.userdata3\.json$/i)
      .optional(),
    Expressions: z
      .array(z.object({ Name: z.string().optional(), File: z.string().regex(/\.exp3\.json$/i) }))
      .optional(),
    Motions: z
      .record(
        z.string(),
        z.array(
          z.object({
            File: z.string().regex(/\.motion3\.json$/i),
            Sound: z
              .string()
              .regex(/\.(wav|mp3)$/i)
              .optional()
          })
        )
      )
      .optional()
  }),
  Groups: z.array(z.object({ Name: z.string(), Ids: z.array(z.string()) })).optional()
})

function invalid(): never {
  fail(422, 'invalid_model')
}

function safePath(name: string) {
  return (
    name.length <= 512 &&
    name
      .split('/')
      .every(
        (part) =>
          part &&
          !part.startsWith('.') &&
          !/[\\%?#:\x00-\x1f\x7f]|[. ]$/.test(part) &&
          !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part)
      )
  )
}

async function directory(path: string) {
  if (!isAbsolute(path) || path.startsWith('//') || path.startsWith('\\\\')) invalid()
  const exact = resolve(path)
  if ((await realpath(exact)) !== exact || !(await lstat(exact)).isDirectory()) invalid()
  return exact
}

// Read and copy from the same open descriptor. Never follow a link, including
// an in-folder alias, or accept a pipe, hard link or executable.
async function source<T>(
  folder: string,
  name: string,
  limit: number,
  read: (fd: FileHandle, size: number) => Promise<T>
) {
  if (!safePath(name)) invalid()
  const path = join(folder, name)
  const before = await lstat(path)
  if (!before.isFile() || before.nlink !== 1 || (await realpath(path)) !== path) invalid()
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await fd.stat()
    if (
      !info.isFile() ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      info.nlink !== 1 ||
      info.size < 1 ||
      (info.mode & 0o111) !== 0
    )
      invalid()
    if (process.platform === 'linux' && (await realpath('/proc/self/fd/' + fd.fd)) !== path) invalid()
    if (info.size > limit) fail(413, 'model_too_large')
    const result = await read(fd, info.size)
    if ((await fd.stat()).ctimeMs !== info.ctimeMs) invalid()
    return result
  } finally {
    await fd.close()
  }
}

const usable = (value: string) =>
  !!value && value.length <= 200 && value.trim() === value && !/[\x00-\x1f]/.test(value)
function mapping(expressions: string[], motions: string[]) {
  const match = (names: string[], pattern: RegExp) => names.find((name) => pattern.test(name))
  const neutral = match(expressions, /neutral|normal|default/i) ?? expressions[0] ?? 'neutral'
  const idleMotion = match(motions, /^idle$/i) ?? motions[0] ?? 'Idle'
  function state(emotion: Emotion, pattern: RegExp) {
    const find = (names: string[]) =>
      names.find((name) => name.toLowerCase() === emotion) ?? match(names, pattern)
    return { expression: find(expressions) ?? neutral, motion: find(motions) ?? idleMotion }
  }
  return {
    idleMotion,
    emotionMap: {
      neutral: { expression: neutral, motion: idleMotion },
      thinking: state('thinking', /think|ponder/i),
      alert: state('alert', /alert|surprise|serious/i),
      happy: state('happy', /happy|smile|joy/i),
      apologetic: state('apologetic', /apolog|sorry|sad/i)
    }
  }
}

// The caller supplies the signed picker's directory. Import repeats the scan
// against current files and stages the exact definition bytes it validated.
// Exporters can rename physics and parameter sidecars. Only accept a generic
// JSON name if its content identifies the expected Cubism file type.
const physics = z.object({ Version: z.literal(3), PhysicsSettings: z.array(z.object({})) })
const display = z.object({ Version: z.literal(3), Parameters: z.array(z.object({})) })
async function metadata(fd: FileHandle, size: number, schema: z.ZodType) {
  if (size > maxDefinition) invalid()
  const data = Buffer.alloc(size)
  if ((await fd.read(data, 0, size, 0)).bytesRead !== size) invalid()
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  if (!schema.safeParse(JSON.parse(text)).success) invalid()
}
async function model(folder: string, file: string, staging?: string) {
  if (!entrySuffix.test(file) || file.includes('/')) invalid()
  const name = file.replace(entrySuffix, '').trim().normalize('NFC')
  if (!name) invalid()
  const bytes = await source(folder, file, maxDefinition, async (fd, size) => {
    const data = Buffer.alloc(size)
    if ((await fd.read(data, 0, size, 0)).bytesRead !== size) invalid()
    return data
  })
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  // A record parser can silently drop this key and leave unchecked motion
  // references in the original bytes served to the renderer.
  const parsed = definition.parse(
    JSON.parse(text, (key, value) => (key === '__proto__' ? invalid() : value))
  )
  const refs = parsed.FileReferences
  const expressions = refs.Expressions ?? []
  const groups = Object.entries(refs.Motions ?? {})
  const motions = groups.flatMap(([, items]) => items)
  const assets = [
    refs.Moc,
    ...refs.Textures,
    refs.Physics,
    refs.Pose,
    refs.DisplayInfo,
    refs.UserData,
    ...expressions.map((e) => e.File),
    ...motions.flatMap((m) => [m.File, m.Sound])
  ]
  if (assets.length > 1000) fail(413, 'too_many_references')
  let remaining = maxBytes - bytes.length
  for (const path of new Set(assets)) {
    if (path === undefined) continue
    await source(folder, path, remaining, async (fd, size) => {
      remaining -= size
      const header = Buffer.alloc(4)
      await fd.read(header, 0, 4, 0)
      if (path === refs.Moc && !header.equals(Buffer.from('MOC3'))) invalid()
      if (path === refs.Physics && !/\.physics3\.json$/i.test(path)) await metadata(fd, size, physics)
      if (path === refs.DisplayInfo && !/\.cdi3\.json$/i.test(path)) await metadata(fd, size, display)
      if (/^(#!|MZ|\x7fELF)/.test(header.toString('latin1'))) invalid()
      if (!staging) return
      const target = join(staging, path)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      const output = createWriteStream(target, { flags: 'wx', mode: 0o600 })
      await pipeline(fd.createReadStream({ start: 0, end: size - 1, autoClose: false }), output)
      if (output.bytesWritten !== size) invalid()
    })
  }

  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
      .replace(/^-|-$/g, '') || 'model'
  const handle = slug + '-' + createHash('sha256').update(file).update(bytes).digest('hex').slice(0, 16)
  const { idleMotion, emotionMap } = mapping(
    expressions.map((e) => e.Name ?? '').filter(usable),
    groups
      .filter(([, items]) => items.length)
      .map(([group]) => group)
      .filter(usable)
  )
  const lipSyncParam =
    parsed.Groups?.find((g) => g.Name === 'LipSync')?.Ids.find(usable) ?? 'ParamMouthOpenY'
  const manifest = CharacterManifest.parse({
    handle,
    displayName: name.slice(0, 200),
    live2d: { modelJsonPath: '/data/characters/' + handle + '/model3.json', idleMotion, lipSyncParam },
    voice: { provider: 'none', voiceId: 'none', speed: 1, pitch: 0 },
    personaPrompt: '',
    emotionMap
  })
  if (staging) {
    const options = { flag: 'wx', mode: 0o600 }
    await writeFile(join(staging, 'model3.json'), bytes, options)
    await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest), options)
  }
  return {
    manifest,
    summary: {
      file,
      name: manifest.displayName,
      textures: refs.Textures.length,
      expressions: expressions.length,
      motions: motions.length
    }
  }
}

export async function scanModels(folder: string) {
  try {
    const dir = await directory(folder)
    const found = []
    let skipped = 0
    for await (const entry of await opendir(dir)) {
      if (!entrySuffix.test(entry.name)) continue
      try {
        found.push((await model(dir, entry.name)).summary)
      } catch {
        skipped++
      }
    }
    return { found: found.sort((a, b) => a.file.localeCompare(b.file)), skipped }
  } catch {
    fail(422, 'invalid_model_folder')
  }
}

async function entryInfo(path: string) {
  try {
    return await lstat(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}

export async function importModel(
  root: string,
  folder: string,
  file: string
): Promise<CharacterManifest> {
  try {
    const dir = await directory(folder).catch(() => fail(422, 'invalid_model_folder'))
    const mount = await directory(root).catch(() => fail(422, 'unsafe_mount'))
    const tail = relative(dir, mount)
    if (!isAbsolute(tail) && tail.split(sep)[0] !== '..') fail(422, 'unsafe_mount')
    for (let parent = mount; ; parent = dirname(parent)) {
      const git = join(parent, '.git')
      const info = await entryInfo(git)
      if (info && (!info.isDirectory() || (await entryInfo(join(git, 'HEAD')))))
        fail(422, 'unsafe_mount')
      if (parent === dirname(parent)) break
    }
    const staging = await mkdtemp(join(mount, '.import-'))
    try {
      const { manifest } = await model(dir, file, staging)
      const verified = await inspectMount(staging, manifest.handle)
      const dest = join(mount, verified.handle)
      if (await entryInfo(dest)) fail(409, 'mount_exists')
      await rename(staging, dest).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOTEMPTY' || error.code === 'EEXIST') fail(409, 'mount_exists')
        throw error
      })
      return verified
    } catch (error) {
      await rm(staging, { recursive: true, force: true })
      throw error
    }
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { statusCode?: number }
    if (err.code === 'ENOSPC' || err.code === 'EDQUOT') fail(507, 'insufficient_storage')
    if (err.statusCode) throw e
    invalid()
  }
}
