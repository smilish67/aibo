import path from 'node:path'
import { z } from 'zod'
import {
  assetSchema,
  profileSchema,
  spriteManifest,
  type Asset,
  type Profile
} from '../../shared/domain'
import { id } from '../store'
import { applyCodexPetDefaults } from '../ipc/pets/pet-bundle'
import {
  check,
  maxBundle,
  openPack,
  parseJson,
  readLocal,
  safePart,
  siblings,
  sizeOf,
  type ReadPart
} from './bundle'

const json = (x: unknown) => Buffer.from(JSON.stringify(x))
const fileName = z.string().min(1).max(440)
const labelName = z
  .string()
  .min(1)
  .max(80)
  .refine((s) => !['__proto__', 'constructor', 'prototype'].includes(s))
const model = z.object({
  Version: z.literal(3),
  FileReferences: z.object({
    Moc: fileName,
    Textures: z.array(fileName).min(1).max(24),
    Physics: fileName.optional(),
    Pose: fileName.optional(),
    Expressions: z
      .array(z.object({ Name: labelName, File: fileName }))
      .max(128)
      .optional(),
    Motions: z
      .record(
        labelName,
        z
          .array(
            z.object({
              File: fileName,
              FadeInTime: z.number().min(0).max(60).optional(),
              FadeOutTime: z.number().min(0).max(60).optional()
            })
          )
          .max(128)
      )
      .optional()
  }),
  Groups: z
    .array(z.object({ Target: z.string(), Name: z.string(), Ids: z.array(z.string()).max(300) }))
    .max(32)
    .optional(),
  HitAreas: z
    .array(z.object({ Id: z.string(), Name: z.string() }))
    .max(64)
    .optional(),
  Layout: z.record(z.string(), z.number().finite()).optional()
})

async function liveModel(source: Buffer, read: ReadPart, parts: Map<string, Buffer>) {
  const meta = model.parse(parseJson(source))
  const refs = meta.FileReferences
  const seen = new Map<string, string>()
  let total = 0,
    texels = 0
  const add = async (name: string, extension: string) => {
    const original = safePart(name)
    check(original.toLowerCase().endsWith(extension))
    const prev = seen.get(original)
    if (prev) return prev
    check(seen.size < 640)
    const bytes = await read(original)
    check((total += bytes.length) < maxBundle)
    if (extension === '.json') parseJson(bytes, 8 * 1024 * 1024)
    if (extension === '.moc3')
      check(
        bytes.length >= 64 && bytes.toString('ascii', 0, 4) === 'MOC3',
        'MOC3 모델 헤더를 확인해 주세요.'
      )
    if (extension === '.png') {
      const { width, height } = sizeOf(bytes, 'png')
      check((texels += width * height) <= 67108864, '텍스처 해상도의 합이 너무 커요.')
    }
    const mapped = 'part-' + seen.size + extension
    parts.set(mapped, bytes)
    seen.set(original, mapped)
    return mapped
  }
  refs.Moc = await add(refs.Moc, '.moc3')
  for (let i = 0; i < refs.Textures.length; i++)
    refs.Textures[i] = await add(refs.Textures[i], '.png')
  if (refs.Physics) refs.Physics = await add(refs.Physics, '.json')
  if (refs.Pose) refs.Pose = await add(refs.Pose, '.json')
  for (const x of refs.Expressions ?? []) x.File = await add(x.File, '.json')
  for (const row of Object.values(refs.Motions ?? {}))
    for (const motion of row) motion.File = await add(motion.File, '.json')
  parts.set('avatar.model3.json', json(meta))
  return {
    entry: 'avatar.model3.json',
    kind: 'live2d',
    motions: Object.entries(refs.Motions ?? {})
      .filter(([, v]) => v.length)
      .map(([k]) => k),
    expressions: (refs.Expressions ?? []).map((e) => e.Name)
  }
}
function validateVrm(b: Buffer) {
  check(
    b.length > 20 &&
      b.toString('ascii', 0, 4) === 'glTF' &&
      b.readUInt32LE(4) === 2 &&
      b.readUInt32LE(8) === b.length &&
      b.toString('ascii', 16, 20) === 'JSON'
  )
  const size = b.readUInt32LE(12)
  check(size + 28 <= b.length)
  const gltf = parseJson(b.subarray(20, 20 + size), 12 * 1024 * 1024)
  check(gltf.extensions?.VRM || gltf.extensions?.VRMC_vrm, 'VRM 모델의 휴머노이드 정보가 필요해요.')
  const todo = [gltf]
  while (todo.length) {
    const item = todo.pop()
    if (item && typeof item === 'object') {
      check(!Object.hasOwn(item, 'uri'), '외부 URI를 참조하는 VRM은 사용할 수 없어요.')
      for (const child of Object.values(item)) todo.push(child)
    }
  }
  check(
    gltf.buffers?.length === 1 &&
      gltf.buffers[0].byteLength <= b.length &&
      gltf.nodes?.length <= 15000 &&
      gltf.accessors?.length <= 20000
  )
  for (const a of gltf.accessors || [])
    check(Number.isSafeInteger(a.count) && a.count >= 0 && a.count <= 5000000)
  return Object.keys(gltf.extensions?.VRMC_vrm?.expressions?.preset ?? {})
    .filter((s) => s.length <= 80)
    .slice(0, 128)
}
export function portableProfile(raw: unknown): Profile {
  const data = profileSchema.parse(raw)
  return {
    ...data,
    tools: data.tools.filter((t) => t !== 'connectors'),
    support: data.support ? { ...data.support, allChats: false, modelActions: false } : undefined,
    providerId: 'local',
    assetId: null,
    voice: { ...data.voice, engine: 'system', voice: '', enabled: false }
  }
}
export type CharacterImport = { parts: Map<string, Buffer>; asset?: Asset; profile?: Profile }
export async function readLiveModel(
  label: string,
  source: Buffer,
  read: ReadPart
): Promise<CharacterImport> {
  const parts = new Map<string, Buffer>()
  const spec = await liveModel(source, read, parts)
  return { parts, asset: assetSchema.parse({ ...spec, id: id(), label: label.slice(0, 128) }) }
}
export async function readCharacter(file: string, asSheet = false): Promise<CharacterImport> {
  const label = path.basename(file).slice(0, 128)
  const bytes = await readLocal(file)
  let entry = label,
    source: Buffer = bytes,
    read = await siblings(file)
  const parts = new Map<string, Buffer>()
  let profile: Profile | undefined
  if (/\.(aibo|zip|codex-pet)$/i.test(file)) {
    const pack = openPack(bytes)
    if (pack.names.includes('aibo.json')) {
      const meta = parseJson(await pack.read('aibo.json'), 50000)
      check(meta?.format === 'aibo.character/1', '이 캐릭터 꾸러미의 버전을 지원하지 않아요.')
      profile = portableProfile(meta.profile)
      if (meta.entry === null) return { parts, profile }
      entry = safePart(meta.entry)
      asSheet = meta.sheet === true
    } else {
      const candidates = pack.names.filter((n) =>
        /(?:\.model3\.json|(?:^|\/)pet\.json|\.vrm)$/i.test(n)
      )
      check(candidates.length === 1, '압축 하나에 model3.json, pet.json 또는 VRM 한 개가 필요해요.')
      entry = candidates[0]
    }
    const dir = path.posix.dirname(entry)
    source = await pack.read(entry)
    read = async (name) => pack.read(dir === '.' ? safePart(name) : dir + '/' + safePart(name))
  }
  let spec: unknown
  if (/\.model3\.json$/i.test(entry)) spec = await liveModel(source, read, parts)
  else if (/\.vrm$/i.test(entry)) {
    const expressions = validateVrm(source)
    parts.set('avatar.vrm', source)
    spec = { kind: 'vrm', entry: 'avatar.vrm', expressions }
  } else if (/(?:^|\/)pet\.json$/i.test(entry)) {
    const manifest = applyCodexPetDefaults(spriteManifest.parse(parseJson(source, 256000)))
    const sheet = await read(safePart(manifest.spritesheetPath))
    const ext = path.extname(manifest.spritesheetPath).toLowerCase()
    const d = sizeOf(sheet, ext)
    const { frame, animations } = manifest
    check(Object.keys(animations ?? {}).length <= 128)
    if (frame) {
      check(frame.width <= d.width && frame.height <= d.height)
      for (const item of Object.values(animations ?? {})) {
        check(
          (item.row + 1) * frame.height <= d.height && item.frames * frame.width <= d.width,
          '프레임 배열이 스프라이트 이미지보다 커요.'
        )
      }
    }
    const saved = { ...manifest, spritesheetPath: 'sheet' + ext }
    parts.set('pet.json', json(saved))
    parts.set(saved.spritesheetPath, sheet)
    spec = {
      kind: 'sprite',
      entry: saved.spritesheetPath,
      sprite: saved,
      motions: Object.keys(animations ?? {})
    }
  } else {
    const ext = path.extname(entry).toLowerCase()
    sizeOf(source, ext)
    const image = 'art' + ext
    parts.set(image, source)
    spec = { kind: asSheet ? 'sprite' : 'image', entry: image }
  }
  const asset = assetSchema.parse({ ...(spec as object), id: id(), label })
  return { parts, asset, profile: profile ? { ...profile, assetId: asset.id } : undefined }
}
