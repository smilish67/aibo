import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sql } from '../db/connect.ts'
import { fixture } from './fixture.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installStudio } from '../src/characters/studio.ts'

const calm = { expression: 'rest', motion: 'Still' }
const smile = { expression: 'cheer', motion: 'Wave' }
const emotionMap = { neutral: calm, thinking: calm, alert: calm, happy: smile, apologetic: calm }
const voice = { provider: 'local-tts', voiceId: 'supplied', speed: 1, pitch: 0 }
const profile = { displayName: '새봄', personaPrompt: '작업을 정리한다.', emotionMap, voice }
const proposal = {
  displayName: profile.displayName,
  personaPrompt: profile.personaPrompt,
  emotionMap,
  speechStyle: '차분하게',
  sample: '같이 정리할까요?'
}

async function setup(t: TestContext, named = true) {
  const calls: string[] = []
  let answer: string | null = JSON.stringify(proposal)
  const context = await fixture(t, [
    installCharacters,
    async (ctx) =>
      installStudio(ctx, async (actor, prompt) => {
        assert.equal(actor.workspaceId, context.w)
        calls.push(prompt)
        return answer
      })
  ])
  const { data, base, app } = context
  const root = join(data, 'characters')
  const source = join(root, 'spring')
  await mkdir(join(source, 'model'), { recursive: true })
  const manifest = {
    ...profile,
    personaPrompt: 'private instructions',
    displayName: '봄',
    handle: 'spring',
    live2d: {
      modelJsonPath: '/data/characters/spring/model/model3.json',
      idleMotion: 'Still',
      lipSyncParam: 'Mouth'
    }
  }
  const references = {
    Moc: 'body.moc3',
    Textures: ['face.png'],
    ...(named
      ? {
          Expressions: [
            { Name: 'rest', File: 'a.json' },
            { Name: 'cheer', File: 'b.json' }
          ],
          Motions: {
            Still: [{ File: 'c.json' }],
            Wave: [{ File: 'd.json', Sound: 'hi.wav' }],
            Empty: []
          }
        }
      : {})
  }
  const files = {
    'manifest.json': JSON.stringify(manifest),
    'model/model3.json': JSON.stringify({ Version: 3, FileReferences: references }),
    'model/body.moc3': 'MOC3 marker',
    'model/face.png': 'marker',
    'model/a.json': '{}',
    'model/b.json': '{}',
    'model/c.json': '{}',
    'model/d.json': '{}',
    'model/hi.wav': 'test',
    'model/unrelated.json': '{}'
  }
  for (const [name, body] of Object.entries(files)) await writeFile(join(source, name), body)
  const api = base + '/characters'
  const path = api + '/spring/studio'
  const post = (url: string, payload: Record<string, unknown> = {}) =>
    app.inject({ url, method: 'POST', payload })
  assert.equal((await post(api, { handle: 'spring' })).statusCode, 200)
  return {
    ...context,
    calls,
    api,
    path,
    post,
    source,
    root,
    setAnswer: (v: string | null) => {
      answer = v
    }
  }
}

test('inspects referenced files, limits agent inputs and returns only a reviewed draft', async (t) => {
  const { app, api, path, post, calls, root, setAnswer } = await setup(t)
  const info = (await app.inject(path)).json()
  assert.deepEqual(info.expressions, ['rest', 'cheer'])
  assert.deepEqual(info.motions, ['Still', 'Wave'])
  assert.equal(info.missingRuntime.length, 3)
  const brief = '차분한 동료'
  const request = () => post(path + '/draft', { brief })
  assert.deepEqual((await request()).json(), proposal)
  assert.match(calls[0], /차분한 동료/)
  assert.match(calls[0], /cheer/)
  assert.doesNotMatch(calls[0], /private instructions|face.png|supplied|moc3/)
  for (const bad of [
    'invalid',
    JSON.stringify({ ...proposal, script: 'bad' }),
    JSON.stringify({ ...proposal, emotionMap: { ...emotionMap, happy: undefined } })
  ]) {
    setAnswer(bad)
    assert.equal((await request()).json().code, 'invalid_studio_draft')
  }
  setAnswer(
    JSON.stringify({ ...proposal, emotionMap: { ...emotionMap, happy: { ...smile, motion: 'Empty' } } })
  )
  assert.equal((await request()).json().code, 'unknown_binding')
  setAnswer(null)
  assert.equal((await request()).statusCode, 503)
  assert.deepEqual(await readdir(root), ['spring'])
  assert.equal((await app.inject(api)).json()[0].manifest.displayName, '봄')
})

test('new workspace profile shares only referenced assets and activates independently', async (t) => {
  const { app, api, post, path, source, root, events } = await setup(t)
  await post(api + '/spring/activate')
  assert.equal((await post(path + '/create', { ...profile, handle: 'other' })).statusCode, 400)
  assert.equal(
    (
      await post(path + '/create', {
        ...profile,
        emotionMap: { ...emotionMap, happy: { ...smile, expression: '../a' } }
      })
    ).statusCode,
    422
  )
  const response = await post(path + '/create', profile)
  assert.equal(response.statusCode, 200)
  const { manifest, active } = response.json()
  assert.equal(active, false)
  const dest = join(root, manifest.handle)
  for (const name of [
    'model/model3.json',
    'model/body.moc3',
    'model/hi.wav',
    'model/d.json',
    'model/face.png'
  ]) {
    assert.equal((await stat(join(dest, name))).ino, (await stat(join(source, name))).ino)
  }
  assert(!(await readdir(join(dest, 'model'))).includes('unrelated.json'))
  assert.equal(JSON.parse(await readFile(join(dest, 'manifest.json'), 'utf8')).personaPrompt, '')
  const endpoint = api + '/' + manifest.handle
  assert.equal((await app.inject(endpoint + '/assets/model/face.png')).statusCode, 200)
  assert.equal(
    (
      await app.inject({
        url: endpoint,
        method: 'PUT',
        payload: { ...manifest, displayName: '새 이름' }
      })
    ).statusCode,
    200
  )
  assert.equal((await post(endpoint + '/activate')).json().active, true)
  const list = (await app.inject(api)).json()
  assert.equal(list.length, 2)
  assert.equal(list[0].manifest.displayName, '새 이름')
  assert.equal(list[1].manifest.displayName, '봄')
  assert.equal(list[1].active, false)
  assert.deepEqual(events.at(-1), { type: 'character:active', handle: manifest.handle })
})
test('membership and role precede model access, generation and creation', async (t) => {
  const { app, actor, path, post, calls, w } = await setup(t)
  assert.equal((await app.inject(path.replace(w, 'elsewhere'))).statusCode, 403)
  assert.equal((await app.inject(path.replace('spring', 'missing'))).statusCode, 404)
  actor.role = 'member'
  assert.equal((await app.inject(path)).statusCode, 403)
  assert.equal((await post(path + '/draft', { brief: '요청' })).statusCode, 403)
  assert.equal((await post(path + '/create', profile)).statusCode, 403)
  assert.deepEqual(calls, [])
})
test('manifest-only bindings are separate and a failed insert cleans the temporary mount', async (t) => {
  const { app, db, path, post, root } = await setup(t, false)
  const info = (await app.inject(path)).json()
  assert.deepEqual(info.expressions, [])
  assert.deepEqual(info.bindings.expressions, ['rest', 'cheer'])
  assert.deepEqual((await post(path + '/draft', { brief: '차분하게' })).json(), proposal)
  await db.rows(
    sql`CREATE TRIGGER reject_character BEFORE INSERT ON characters BEGIN SELECT RAISE(ABORT,'rollback'); END`
  )
  assert.equal((await post(path + '/create', profile)).statusCode, 500)
  assert.deepEqual(await readdir(root), ['spring'])
})
