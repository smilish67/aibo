import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile, readdir, symlink, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ZipFile } from 'yazl'
import { buffer } from 'node:stream/consumers'
import { installCharacters } from '../src/characters/index.ts'
import { inspectMount, installZip } from '../src/characters/mount.ts'
import { voiceStream } from '../src/characters/stream.ts'
import { fixture } from './fixture.ts'

function resources(handle: string) {
  const state = { expression: 'shy', motion: 'waves' }
  const manifest = {
    handle,
    displayName: handle,
    live2d: {
      modelJsonPath: '/data/characters/' + handle + '/model3.json',
      idleMotion: 'Idle',
      lipSyncParam: 'ParamMouthOpenY'
    },
    voice: { provider: 'local-tts', voiceId: 'fixture', speed: 1, pitch: 0 },
    personaPrompt: 'Test',
    emotionMap: { neutral: state, happy: state, alert: state, thinking: state, apologetic: state }
  }
  // Only boundary-test bytes. The real render test requires a separately mounted package.
  return {
    'manifest.json': JSON.stringify(manifest),
    'model3.json': JSON.stringify({
      Version: 3,
      FileReferences: { Moc: 'model.moc3', Textures: ['face.png'] }
    }),
    'model.moc3': 'MOC3 test marker',
    'face.png': 'example'
  }
}
async function archive(files: Record<string, string>) {
  const zip = new ZipFile()
  for (const [name, text] of Object.entries(files)) zip.addBuffer(Buffer.from(text), name)
  zip.end()
  return buffer(zip.outputStream)
}
test('register, edit, activate across two clients; only one simultaneous active model', async (t) => {
  const { app, data, events, actor, base } = await fixture(t, [installCharacters])
  const path = base + '/characters'
  for (const handle of ['sora', 'june']) {
    const dir = join(data, 'characters', handle)
    await mkdir(dir)
    for (const [name, text] of Object.entries(resources(handle))) await writeFile(join(dir, name), text)
    const res = await app.inject({ method: 'POST', url: path, payload: { handle } })
    assert.equal(res.statusCode, 200, res.body)
    const m = res.json().manifest
    m.voice.speed = 1.25
    m.emotionMap.apologetic.motion = 'Bow'
    const saved = await app.inject({ method: 'PUT', url: path + '/' + handle, payload: m })
    assert.equal(saved.statusCode, 200, saved.body)
    assert.deepEqual(saved.json().manifest, m)
  }
  const responses = await Promise.all(
    ['sora', 'june'].map((handle) =>
      app.inject({ method: 'POST', url: path + '/' + handle + '/activate' })
    )
  )
  assert(responses.every((r) => r.statusCode === 200))
  assert.equal((await app.inject(path)).json().filter((m: { active: boolean }) => m.active).length, 1)
  assert.equal(events.filter((e) => e.type === 'character:active').length, 2)
  const asset = await app.inject(path + '/june/assets/model3.json')
  assert.equal(asset.statusCode, 200)
  assert.equal(
    (
      await app.inject({
        url: path + '/june/assets/model3.json',
        headers: { 'if-none-match': asset.headers.etag! }
      })
    ).statusCode,
    304
  )
  assert.equal((await app.inject(path + '/june/assets/manifest.json')).statusCode, 404)
  actor.role = 'guest'
  assert.equal((await app.inject({ url: path + '/sora/activate', method: 'POST' })).statusCode, 403)
  assert.equal((await app.inject(base + '/voice/health')).statusCode, 200)
})
test('mounted models cannot escape, executable uploads are refused and ZIP installs are atomic', async (t) => {
  const { data } = await fixture(t, [installCharacters])
  const dir = join(data, 'characters')
  const files = resources('april')
  await assert.rejects(installZip(dir, await archive({ ...files, 'plugin.js': 'example' })))
  await assert.rejects(installZip(dir, await archive({ ...files, 'model.moc3': 'wrong format' })))
  await assert.rejects(
    installZip(
      dir,
      await archive({ ...files, 'model3.json': files['model3.json'].replace('face.png', '../face.png') })
    )
  )
  assert.deepEqual(await readdir(dir), [])
  const valid = await archive(files)
  assert.equal((await installZip(dir, valid)).handle, 'april')
  await assert.rejects(installZip(dir, valid))
  const texture = join(dir, 'april', 'face.png')
  await rm(texture)
  await symlink(import.meta.filename, texture)
  await assert.rejects(inspectMount(join(dir, 'april')))
  assert.deepEqual(await readdir(dir), ['april'])
})
test('voice stream validates session and ordering across split UTF-8 frames', async () => {
  const frame = {
    type: 'voice:frame',
    sessionId: 'voice',
    seq: 1,
    tsMs: 2,
    rms: 0.1,
    viseme: 'AA',
    emotion: 'thinking',
    captionDelta: '안녕'
  }
  const bytes = Buffer.from(JSON.stringify(frame) + '\n')
  const res = new Response(
    new ReadableStream({
      start(c) {
        for (const b of bytes) c.enqueue(Uint8Array.of(b))
        c.close()
      }
    })
  )
  assert.equal((await buffer(voiceStream(res, 'voice'))).toString(), bytes.toString())
  await assert.rejects(buffer(voiceStream(new Response(bytes), 'wrong')))
  await assert.rejects(buffer(voiceStream(new Response(Buffer.concat([bytes, bytes])), 'voice')))
})
