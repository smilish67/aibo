import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { connect } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { installSecurity } from '../src/security/index.ts'
import type { Context, Module } from '../src/contract.ts'

/** Disposable private operator, project and loopback API with the real origin/cookie guard. */
export async function live(t: TestContext, modules: Module[], database = 'sqlite::memory:') {
  delete process.env.PUBLIC_ORIGIN
  for (const k of Object.keys(process.env)) if (k.startsWith('GOOGLE_')) delete process.env[k]
  const data = await mkdtemp(join(tmpdir(), 'aibo-live-'))
  const db = await connect(database)
  let ctx!: Context
  const app = await createApp(
    db,
    [
      installSecurity,
      ...modules,
      async (c) => {
        ctx = c
      }
    ],
    data
  )
  t.after(async () => {
    await app.close()
    await rm(data, { recursive: true, force: true })
  })
  const origin = await app.listen({ port: 0, host: '127.0.0.1' })
  const credentials = {
    email: randomUUID() + '@example.invalid',
    password: randomBytes(18).toString('hex')
  }
  const fetchAs = async (path: string, method = 'GET', body?: object, cookie = '') =>
    fetch(origin + path, {
      headers: { cookie, origin, ...(body ? { 'content-type': 'application/json' } : {}) },
      method,
      body: body && JSON.stringify(body)
    })
  async function create(signup = false) {
    const res = await fetchAs(
      '/api/auth/' + (signup ? 'register' : 'login'),
      'POST',
      signup ? { ...credentials, name: '아이보' } : credentials
    )
    assert.equal(res.status, 200)
    const cookie = res.headers.get('set-cookie')!.split(';')[0]
    const account = await res.json()
    async function api(path: string, method = 'GET', body?: object, status = 200) {
      const response = await fetchAs(path, method, body, cookie)
      const value = response.status === 204 ? undefined : await response.json()
      assert.equal(response.status, status, path + ' ' + String(value?.code ?? ''))
      return value
    }
    return { api, cookie, deviceId: account.deviceId as string, userId: account.user.id as string }
  }
  const owner = await create(true)
  const w = (await owner.api('/api/workspaces'))[0].id as string
  const base = '/api/workspaces/' + w
  const p = (await owner.api(base + '/projects', 'POST', { name: '드래곤', keyPrefix: 'DR' }))
    .id as string
  return { w, p, app, ctx, db, base, project: base + '/projects/' + p, origin, data, owner, create }
}
