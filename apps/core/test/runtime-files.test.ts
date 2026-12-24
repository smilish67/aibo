import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { link, mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { installCharacters } from '../src/characters/index.ts'
import { live } from './live.ts'

// Short texts that begin like the real files, which are not part of Aibo.
const pixi = '/*!\n * pixi.js - v6.5.10\n * Compiled for a test\n */\nvar PIXI = {}\n'
const core = '/**\n * Live2D Cubism Core\n */\nvar Live2DCubismCore = {}\n'
const display = '!function () { return "Cubism4InternalModel" }()\n'
const names = ['pixi.min.js', 'live2dcubismcore.min.js', 'pixi-live2d-display-cubism4.min.js']

async function place(t: TestContext, edition: 'pc' | 'server' = 'pc') {
  const before = process.env.AIBO_DESKTOP_TOKEN
  if (edition === 'pc') process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
  else delete process.env.AIBO_DESKTOP_TOKEN
  t.after(() => {
    if (before === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = before
  })
  const room = await live(t, [installCharacters])
  const path = room.base + '/characters/local/runtime'
  const folder = join(room.data, 'characters', 'runtime')
  async function add(contents: (string | Buffer)[], cookie = room.owner.cookie) {
    const form = new FormData()
    for (const content of contents)
      form.append('file', new File([new Uint8Array(Buffer.from(content))], randomUUID() + '.txt'))
    const response = await fetch(room.origin + path, {
      method: 'POST',
      headers: { origin: room.origin, cookie },
      body: form
    })
    return { status: response.status, ...(await response.json()) }
  }
  const stored = async () => (await readdir(folder).catch(() => [])).sort()
  const text = (name: string) => readFile(join(folder, name), 'utf8')
  const missing = async () => (await room.owner.api(path)).missing
  return { ...room, path, folder, add, stored, text, missing }
}

test('the three files are known by what is in them, whatever they are called', async (t) => {
  const { add, missing, text } = await place(t)
  assert.deepEqual(await missing(), names)
  assert.deepEqual(await add([display]), { status: 200, missing: names.slice(0, 2), strange: 0 })
  assert.deepEqual(await add([core, pixi]), { status: 200, missing: [], strange: 0 })
  assert.deepEqual(await missing(), [])
  assert.deepEqual(await Promise.all(names.map(text)), [pixi, core, display])
})

test('anything else is named as strange and changes nothing', async (t) => {
  const { add, stored, text } = await place(t)
  await add([pixi])
  const others = [
    '',
    '<!DOCTYPE html>\n<html><head><title>Live2D Cubism Core</title></head></html>\n',
    '\n<html><body><pre>Cubism4InternalModel</pre></body></html>\n',
    pixi.replace('v6.5.10', 'v7.4.2'),
    // The edition that also asks for the file of an older kind of model.
    display + '"Cubism2InternalModel"\n'
  ]
  assert.deepEqual(await add(others), { status: 200, missing: names.slice(1), strange: 5 })
  assert.deepEqual(await stored(), names.slice(0, 1))
  assert.equal(await text(names[0]), pixi)
})

test('a file is replaced whole or not at all', async (t) => {
  const { add, stored, text, folder } = await place(t)
  await add([pixi])
  const former = join(folder, 'former')
  await link(join(folder, names[0]), former)
  const newer = pixi.replace('v6.5.10', 'v6.5.11')
  await add([newer])
  assert.equal(await text(names[0]), newer)
  // Whoever was reading it meanwhile still has all of the former one.
  assert.equal(await readFile(former, 'utf8'), pixi)
  const large = Buffer.concat([Buffer.from(core), Buffer.alloc(8 * 1024 * 1024)])
  assert.equal((await add([large])).status, 413)
  await mkdir(join(folder, names[2]))
  assert.notEqual((await add([display])).status, 200)
  assert.deepEqual(await stored(), ['former', names[2], names[0]])
})

test('only the owner of the PC may see or add them', async (t) => {
  const { create, db, w, path, add, stored } = await place(t)
  const id = randomUUID()
  const second = await create()
  await db.rows(sql`INSERT INTO users(id,email,name,password_hash)
    VALUES(${id},${id + '@example.invalid'},'지은','!')`)
  await db.rows(sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${id},'owner')`)
  await db.rows(sql`UPDATE auth_sessions SET user_id=${id} WHERE device_id=${second.deviceId}`)
  assert.equal((await second.api(path, 'GET', undefined, 403)).code, 'operator_only')
  assert.equal((await add([pixi], second.cookie)).code, 'operator_only')
  assert.deepEqual(await stored(), [])
})

test('a server has no way to add them', async (t) => {
  const { owner, path, add, stored } = await place(t, 'server')
  await owner.api(path, 'GET', undefined, 404)
  assert.equal((await add([pixi])).status, 404)
  assert.deepEqual(await stored(), [])
})
