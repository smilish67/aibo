import assert from 'node:assert/strict'
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  truncate,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { importModel, scanModels } from '../src/characters/local-model.ts'
import { inspectMount, relativeModel } from '../src/characters/mount.ts'

const file = '여름 소리.model3.json'
const basic = { Moc: 'body.moc3', Textures: ['art/얼굴.png'] }
const invalid = { statusCode: 422, code: 'invalid_model', message: 'invalid_model' }
async function fixture(t: TestContext) {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'local-model-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'characters')
  const folder = join(base, 'selected')
  await mkdir(root)
  await mkdir(join(folder, 'art'), { recursive: true })
  const put = (path: string, data = '{}') => writeFile(join(folder, path), data, { mode: 0o600 })
  const entry = (extra: Record<string, unknown>, path = file) =>
    put(path, JSON.stringify({ Version: 3, FileReferences: { ...basic, ...extra } }))
  // Disposable markers only. No renderable assets or runtime.
  await put(basic.Moc, 'MOC3 marker')
  await put(basic.Textures[0], 'pixels')
  await entry({})
  return { base, root, folder, put, entry }
}

test('scan only direct entries and import the chosen definition with its declared resources', async (t) => {
  const { folder, root, put, entry } = await fixture(t)
  await entry({}, 'art/nested.model3.json')
  await entry({}, 'other.model3.json')
  await put('bad.model3.json', '{')
  await entry({ Textures: ['missing.png'] }, 'missing.model3.json')
  await put('manifest.json', '{"personaPrompt":"ignored"}')
  await put('runtime.js', 'unused')
  await put('art/unused.png')
  const files = [
    'pose.pose3.json',
    'body.physics3.json',
    'info.cdi3.json',
    'body.userdata3.json',
    'art/a.exp3.json',
    'art/b.exp3.json',
    'art/a.motion3.json',
    'art/b.motion3.json',
    'sound.wav'
  ]
  for (const path of files) await put(path)
  await put(
    file,
    JSON.stringify({
      Version: 3,
      Groups: [{ Name: 'LipSync', Ids: ['Mouth'] }],
      FileReferences: {
        ...basic,
        Pose: files[0],
        Physics: files[1],
        DisplayInfo: files[2],
        UserData: files[3],
        Expressions: [
          { Name: 'Smile', File: files[4] },
          { Name: 'Normal', File: files[5] }
        ],
        Motions: {
          Happy: [{ File: files[6], Sound: files[8] }],
          Idle: [{ File: files[7] }, { File: files[6] }]
        }
      }
    })
  )
  const before = await readdir(folder, { recursive: true })
  const { found, skipped } = await scanModels(folder)
  assert.equal(skipped, 2)
  assert.equal(found.length, 2)
  assert.deepEqual(
    found.find((m) => m.file === file),
    { file, name: '여름 소리', textures: 1, expressions: 2, motions: 3 }
  )
  const m = await importModel(root, folder, file)
  const installed = join(root, m.handle)
  assert.deepEqual(await inspectMount(installed, m.handle), m)
  assert.equal(m.displayName, '여름 소리')
  assert.equal(m.personaPrompt, '')
  assert.equal(m.live2d.lipSyncParam, 'Mouth')
  assert.equal(m.live2d.idleMotion, 'Idle')
  assert.deepEqual(m.voice, { provider: 'none', voiceId: 'none', speed: 1, pitch: 0 })
  assert.deepEqual(m.emotionMap.neutral, { expression: 'Normal', motion: 'Idle' })
  assert.deepEqual(m.emotionMap.happy, { expression: 'Smile', motion: 'Happy' })
  assert.deepEqual(m.emotionMap.thinking, m.emotionMap.neutral)
  assert.deepEqual(await readdir(folder, { recursive: true }), before)
  assert.deepEqual(await readFile(join(installed, relativeModel(m))), await readFile(join(folder, file)))
  assert.deepEqual(
    (await readdir(installed, { recursive: true })).sort(),
    ['manifest.json', relativeModel(m), 'art', basic.Moc, ...basic.Textures, ...files].sort()
  )
  await put(basic.Moc, 'changed')
  assert.equal(await readFile(join(installed, basic.Moc), 'utf8'), 'MOC3 marker')
  assert.equal((await stat(join(installed, basic.Moc))).mode & 0o111, 0)
})

test('single entry with no expressions or motions, concurrent and repeated installs never overwrite', async (t) => {
  const { root, folder } = await fixture(t)
  assert.deepEqual(await scanModels(folder), {
    found: [{ file, name: '여름 소리', textures: 1, expressions: 0, motions: 0 }],
    skipped: 0
  })
  const install = () => importModel(root, folder, file)
  const results = await Promise.allSettled([install(), install()])
  const ok = results.find((r) => r.status === 'fulfilled')
  assert.ok(ok)
  assert.equal(results.find((r) => r.status === 'rejected')?.reason.code, 'mount_exists')
  const m = ok.value
  for (const state of Object.values(m.emotionMap))
    assert.deepEqual(state, { expression: 'neutral', motion: 'Idle' })
  await assert.rejects(install(), { statusCode: 409, code: 'mount_exists' })
  assert.deepEqual(await readdir(root), [m.handle])
  assert.deepEqual(await inspectMount(join(root, m.handle)), m)
})

test('reject unsafe selection, traversal, scripts and malformed references without leaking paths', async (t) => {
  const { root, folder, put, entry } = await fixture(t)
  await entry({}, 'art/nested.model3.json')
  for (const input of [
    'art/nested.model3.json',
    '../' + file,
    join(folder, file),
    'manifest.json',
    'absent.model3.json'
  ])
    await assert.rejects(importModel(root, folder, input), invalid)
  await put('script.js')
  for (const extra of [
    { Textures: ['../other.png'] },
    { Textures: ['art/../unused.png'] },
    { Textures: ['art\\face.png'] },
    { Textures: ['https://example.invalid/a.png'] },
    { Textures: ['art/%2e%2e/face.png'] },
    { Textures: [] },
    { Moc: 'script.js' },
    { Physics: 'script.js' },
    { Pose: 'unrelated.json' },
    { Expressions: [{ File: 'script.js' }] },
    { Motions: { ['__proto__']: [{ File: 'script.js' }] } },
    { Motions: { Idle: [{ File: 'idle.motion3.json', Sound: 'script.js' }] } },
    { UserData: 'missing.userdata3.json' }
  ]) {
    await entry(extra)
    assert.deepEqual(await scanModels(folder), { found: [], skipped: 1 })
    await assert.rejects(importModel(root, folder, file), invalid)
  }
  await put(file, '{"secret":"private"')
  await assert.rejects(importModel(root, folder, file), invalid)
  await entry({})
  await put(basic.Moc, 'wrong')
  await assert.rejects(importModel(root, folder, file), invalid)
  assert.deepEqual(await readdir(root), [])
})

test('revalidate after selection, disallow file, folder and hard links including local aliases', async (t) => {
  const { base, folder, root, put, entry } = await fixture(t)
  assert.equal((await scanModels(folder)).found.length, 1)
  const path = join(folder, basic.Textures[0])
  const other = join(base, 'other.png')
  await writeFile(other, 'outside')
  await rm(path)
  await symlink(other, path)
  await assert.rejects(importModel(root, folder, file), invalid)
  await rm(path)
  await link(other, path)
  await assert.rejects(importModel(root, folder, file), invalid)
  await rm(path)
  await put(basic.Textures[0])
  await symlink(join(folder, 'art'), join(folder, 'alias'), 'dir')
  await entry({ Textures: ['alias/얼굴.png'] })
  await assert.rejects(importModel(root, folder, file), invalid)
  await entry({})
  await symlink(join(folder, file), join(folder, 'link.model3.json'))
  await assert.rejects(importModel(root, folder, 'link.model3.json'), invalid)
  const linked = join(base, 'linked')
  await symlink(folder, linked, 'dir')
  await assert.rejects(scanModels(linked), { code: 'invalid_model_folder' })
  await assert.rejects(importModel(root, linked, file), { code: 'invalid_model_folder' })
  await assert.rejects(importModel(linked, folder, file), { code: 'unsafe_mount' })
  assert.deepEqual(await readdir(root), [])
})

test('limit definition, combined bytes and count, and refuse executable files disguised as data', async (t) => {
  const { root, folder, entry, put } = await fixture(t)
  const install = () => importModel(root, folder, file)
  await truncate(join(folder, file), 2 * 1024 * 1024 + 1)
  await assert.rejects(install(), { statusCode: 413, code: 'model_too_large' })
  await entry({ Expressions: Array(1000).fill({ File: 'a.exp3.json' }) })
  await assert.rejects(install(), { statusCode: 413, code: 'too_many_references' })
  await entry({})
  const path = join(folder, basic.Textures[0])
  await truncate(path, 128 * 1024 * 1024)
  await assert.rejects(install(), { statusCode: 413, code: 'model_too_large' })
  await put(basic.Textures[0], '#!/bin/sh')
  await assert.rejects(install(), invalid)
  await put(basic.Textures[0], 'pixels')
  await chmod(path, 0o700)
  await assert.rejects(install(), invalid)
  assert.deepEqual(await readdir(root), [])
})

test('never stage into the selected folder or a Git working tree', async (t) => {
  const { root, base, folder } = await fixture(t)
  await assert.rejects(importModel(folder, folder, file), { code: 'unsafe_mount' })
  await writeFile(join(base, '.git'), 'marker')
  await assert.rejects(importModel(root, folder, file), { code: 'unsafe_mount' })
  await rm(join(base, '.git'))
  await mkdir(join(base, '.git'))
  await writeFile(join(base, '.git', 'HEAD'), 'marker')
  await assert.rejects(importModel(root, folder, file), { code: 'unsafe_mount' })
  assert.deepEqual(await readdir(root), [])
})

test('recognize renamed data by its Cubism schema and reject unrelated JSON', async (t) => {
  const { root, folder, put, entry } = await fixture(t)
  await entry({ Physics: 'art/physics.json', DisplayInfo: 'art/parameters.json' })
  await put('art/physics.json', JSON.stringify({ Version: 3, PhysicsSettings: [{}] }))
  await put('art/parameters.json', JSON.stringify({ Version: 3, Parameters: [{ Id: 'p' }] }))
  assert.equal((await scanModels(folder)).found.length, 1)
  const m = await importModel(root, folder, file)
  assert.deepEqual(await inspectMount(join(root, m.handle)), m)
  await put('art/parameters.json', JSON.stringify({ Version: 3, PhysicsSettings: [] }))
  assert.equal((await scanModels(folder)).found.length, 0)
  await assert.rejects(importModel(root, folder, file), invalid)
})
