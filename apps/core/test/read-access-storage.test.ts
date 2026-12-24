import assert from 'node:assert/strict'
import { link, mkdir, readFile, readdir, rename, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { installAssistant } from '../src/assistant/index.ts'
import { installReadAccess } from '../src/assistant/read-access.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { live } from './live.ts'
import { standIn } from './stand-in-endpoint.ts'

test('a standing permission is never taken from a linked, substituted or altered file', async (t) => {
  await standIn(t)
  const { owner, base, data } = await live(t, [installCharacters, installDesk, installAssistant])
  const access = base + '/assistant/read-access'
  const read = (status = 200) => owner.api(access, 'GET', undefined, status)
  const dir = join(data, 'read-access')
  const allow = async (status = 200) => {
    const { binding } = await read()
    await owner.api(access, 'PUT', { binding, category: 'file', policy: 'allow' }, status)
  }

  const trap = join(data, 'trap')
  await mkdir(trap)
  await symlink(trap, dir, 'junction')
  await read(403)
  assert.deepEqual(await readdir(trap), [])
  await unlink(dir)

  await allow()
  const path = join(dir, (await readdir(dir))[0])
  const target = join(data, 'target')
  await rename(path, target)
  for (const make of [symlink, link]) {
    await make(target, path)
    await read(403)
    await unlink(path)
  }
  const record = JSON.parse(await readFile(target, 'utf8'))
  await writeFile(path, JSON.stringify({ ...record, scope: '0'.repeat(64) }))
  await read(403)
})

test('one thing asked about twice at once puts one question to the person', async (t) => {
  await standIn(t)
  let turn!: ReturnType<typeof installReadAccess>
  const { owner, w } = await live(t, [
    installCharacters,
    installDesk,
    async (ctx) => {
      turn = installReadAccess(ctx, () => {})
    }
  ])
  const questions: string[] = []
  const request = new AbortController()
  const reading = turn(
    { workspaceId: w, user: { id: owner.userId }, deviceId: 'pc', role: 'owner' } as never,
    request.signal,
    (frame) => {
      if (frame.type === 'read-access') questions.push(frame.id)
    }
  )
  const things = [{ id: 'room', name: '연봉' }]
  const both = [reading.permit('channel', things), reading.permit('channel', things)]
  for (let tries = 0; !questions.length && tries < 100; tries++)
    await new Promise((next) => setTimeout(next, 20))
  await new Promise((next) => setTimeout(next, 50))
  assert.equal(questions.length, 1)
  request.abort()
  assert.deepEqual(await Promise.all(both), [false, false])
})
