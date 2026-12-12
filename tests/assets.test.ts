import { supportSchema } from '../src/shared/guide'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { zipSync } from 'fflate'
import { Assets } from '../src/main/assets'
import { Store } from '../src/main/store'
import { openPack, safePart } from '../src/main/assets/bundle'
import { readCharacter } from '../src/main/assets/character'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aH0AAAAASUVORK5CYII=',
  'base64'
)
const json = (o: unknown) => Buffer.from(JSON.stringify(o))
function setup(t: { after: (f: () => void) => void }) {
  const home = mkdtempSync(join(tmpdir(), 'aibo-art-'))
  const put = (file: string, data: Uint8Array) => {
    const out = join(home, file)
    writeFileSync(out, data)
    return out
  }
  const store = new Store(':memory:')
  t.after(() => {
    store.close()
    rmSync(home, { recursive: true, force: true })
  })
  return { put, store, assets: new Assets(store) }
}
test('export carries portable public attributes and owner-authorized art only', async (t) => {
  const { put, store, assets } = setup(t)
  const { asset } = await assets.import(put('mori.png', png))
  const p = store.profile(store.active)
  store.saveProfile({
    ...p,
    memory: 'PRIVATE_MEMORY',
    support: supportSchema.parse({ allChats: true, modelActions: true }),
    tools: [...p.tools, 'connectors'],
    assetId: asset!.id,
    providerId: 'PRIVATE_PROVIDER',
    voice: { ...p.voice, voice: 'PRIVATE_VOICE', enabled: true }
  })
  const raw = assets.export(p.id, true)
  assert.doesNotMatch(Buffer.from(raw).toString(), /PRIVATE_/)
  const result = await assets.import(put('shared.aibo', raw))
  assert.equal(result.profile?.providerId, 'local')
  assert.equal(result.profile?.voice.enabled, false)
  assert.equal(result.profile?.support?.allChats, false)
  assert.equal(result.profile?.support?.modelActions, false)
  assert.equal(result.profile?.tools.includes('connectors'), false)
  assert.notEqual(result.asset?.id, asset?.id)
  assert.deepEqual(assets.resolve('/assets/' + result.asset!.id + '/art.png'), png)
  assert.equal(
    (await readCharacter(put('profile.aibo', assets.export(p.id, false)))).asset,
    undefined
  )
  assert.throws(() => assets.remove({ id: asset?.id }))
  assets.remove({ id: result.asset!.id })
  assert.equal(assets.resolve('/assets/' + result.asset!.id + '/art.png'), undefined)
})
test('archives reject unsafe paths, unsupported scripts and remote texture references', async (t) => {
  const { put, assets } = setup(t)
  for (const path of [
    '../a',
    './../a',
    '/x',
    'C:/x',
    '\\\\server\\folder',
    'CON.jpg',
    'asset/../x',
    'https://example.org'
  ])
    assert.throws(() => safePart(path))
  assert.throws(() => openPack(Buffer.from(zipSync({ '../escape': png }))))
  const script = put('plugin.js', Buffer.from('alert(1)'))
  await assert.rejects(assets.installRuntime([script, script]))
  await assert.rejects(assets.import(script))
  assert.equal(assets.resolve('/runtime/core.js'), undefined)
  const moc = Buffer.alloc(80)
  moc.write('MOC3')
  const bytes = zipSync({
    'data/a.model3.json': json({
      Version: 3,
      FileReferences: { Moc: 'model.moc3', Textures: ['https://example.com/a.png'] }
    }),
    'data/model.moc3': moc
  })
  await assert.rejects(assets.import(put('test.zip', bytes)), /경로/)
})
test('sprites and Live2D only preserve referenced typed parts', async (t) => {
  const { put } = setup(t)
  const sprite = await readCharacter(
    put(
      'cat.codex-pet',
      zipSync({
        'cat/pet.json': json({
          spritesheetPath: 'sheet.png',
          frame: { width: 1, height: 1 },
          animations: { jump: { row: 0, frames: 1 } }
        }),
        'cat/sheet.png': png
      })
    )
  )
  assert.equal(sprite.asset?.sprite?.frame?.width, 1)
  const moc = Buffer.alloc(80)
  moc.write('MOC3')
  const config = {
    Version: 3,
    FileReferences: {
      Moc: 'a.moc3',
      Textures: ['face.png'],
      Motions: { Tap: [{ File: 'motions/wave.json', Sound: 'not-transferred.wav' }] }
    }
  }
  const l = await readCharacter(
    put(
      'rig.zip',
      zipSync({
        'a.model3.json': json(config),
        'a.moc3': moc,
        'face.png': png,
        'motions/wave.json': json({}),
        'extra.js': Buffer.from('')
      })
    )
  )
  assert.deepEqual(l.asset?.motions, ['Tap'])
  assert.equal(l.parts.size, 4)
  assert.doesNotMatch(l.parts.get('avatar.model3.json')!.toString(), /not-transferred/)
})
