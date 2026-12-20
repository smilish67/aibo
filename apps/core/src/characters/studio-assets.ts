import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { z } from 'zod'
import type { CharacterManifest } from '@aibo/protocol'
import { fail } from '../contract.ts'
import { asset, inspectMount, relativeModel } from './mount.ts'

const reference = z.object({ File: z.string(), Sound: z.string().optional() })
const model = z.object({
  FileReferences: z.object({
    Moc: z.string(),
    Textures: z.array(z.string()),
    Physics: z.string().optional(),
    Pose: z.string().optional(),
    UserData: z.string().optional(),
    DisplayInfo: z.string().optional(),
    Expressions: z.array(reference.extend({ Name: z.string().optional() })).default([]),
    Motions: z.record(z.string(), z.array(reference)).default({})
  })
})

const runtime = ['pixi.min.js', 'live2dcubismcore.min.js', 'pixi-live2d-display-cubism4.min.js']
export async function missingRuntime(root: string) {
  const missing = []
  for (const name of runtime) {
    if (!(await asset(join(root, 'runtime'), name, true).catch(() => null))) missing.push(name)
  }
  return missing
}

// Only identifiers go to the generator. Never send raw model metadata, paths or files.
function names(values: (string | undefined)[]) {
  return Array.from(
    new Set(
      values.filter(
        (s): s is string =>
          !!s &&
          s.length <= 100 &&
          s.trim() === s &&
          /^[\p{L}\p{M}\p{N} _().+-]+$/u.test(s) &&
          !['constructor', 'prototype', '__proto__'].includes(s)
      )
    )
  )
}
export async function inspectStudio(root: string, source: CharacterManifest) {
  const folder = join(root, source.handle)
  const mount = await inspectMount(folder, source.handle)
  if (mount.live2d.modelJsonPath !== source.live2d.modelJsonPath) fail(422, 'invalid_mount')
  const def = await asset(folder, relativeModel(mount))
  if (def.info.size > 2 * 1024 * 1024) fail(422, 'invalid_mount')
  const refs = model.parse(JSON.parse(await readFile(def.file, 'utf8'))).FileReferences
  const expressions = names(refs.Expressions.map((e) => e.Name))
  const motions = names(Object.keys(refs.Motions).filter((key) => refs.Motions[key].length))
  const states = Object.values(mount.emotionMap)
  // Parameter-driven packages may have no named Cubism clips. Distinguish these
  // bindings from clips whose files have actually been checked.
  const bindings = {
    expressions: names(states.map((s) => s.expression)),
    motions: names([mount.live2d.idleMotion, ...states.map((s) => s.motion)])
  }
  const files = [
    refs.Moc,
    ...refs.Textures,
    refs.Physics,
    refs.Pose,
    refs.UserData,
    refs.DisplayInfo,
    ...refs.Expressions.map((e) => e.File),
    ...Object.values(refs.Motions).flatMap((group) => group.flatMap((m) => [m.File, m.Sound]))
  ]
  return {
    folder,
    def,
    files,
    catalog: { expressions, motions, bindings, textures: refs.Textures.length }
  }
}
export type Inspection = Awaited<ReturnType<typeof inspectStudio>>

// Each public handle must resolve under its own directory for the existing
// renderer, voice loader and activation API. Share only validated model files.
// No directory traversal, symlink following, whole-tree copies or copy fallback.
export async function linkCharacter(root: string, inspected: Inspection, manifest: CharacterManifest) {
  const { folder, def, files } = inspected
  const staging = await mkdtemp(join(root, '.studio-')).catch(() => fail(422, 'mount_not_writable'))
  const destination = join(root, manifest.handle)
  try {
    const share = async (file: string) => {
      if ((await realpath(file)) !== file) fail(422, 'unsafe_mount')
      const target = join(staging, relative(folder, file))
      await mkdir(dirname(target), { recursive: true })
      await link(file, target)
    }
    await share(def.file)
    for (const name of new Set(files)) {
      if (name) await share((await asset(dirname(def.file), name)).file)
    }
    // Conversation instructions are workspace data. Keep them in the DB only.
    await writeFile(join(staging, 'manifest.json'), JSON.stringify({ ...manifest, personaPrompt: '' }), {
      flag: 'wx',
      mode: 0o600
    })
    await inspectMount(staging, manifest.handle)
    await rename(staging, destination)
    return destination
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode) throw e
    fail(422, 'cannot_share_model')
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
