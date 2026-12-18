import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { live } from './live.ts'
import { installRelay } from '../src/relay/server.ts'
import { orcaHost, pair, upstream } from '../../../scripts/orca.ts'
import { assistant } from '../src/assistant/index.ts'

test('only the local secret holder can register a host, approval binds exact input to exactly one shell and one retry', async (t) => {
  const { p, base, project, origin, data, owner } = await live(t, [
    async (ctx) => assistant(await installRelay(ctx), async () => null)(ctx)
  ])
  const root = project + '/terminal/sessions'
  await owner.api(root, 'GET', undefined, 503)
  await owner.api('/api/relay/projects', 'GET', undefined, 401)
  assert.throws(() => upstream('http://insecure.invalid'))
  const key = (await readFile(join(data, '.secrets', 'relay'), 'utf8')).trim()
  const projects = await fetch(origin + '/api/relay/projects', {
    headers: { Authorization: 'Bearer ' + key }
  })
  assert.equal(projects.status, 200)
  assert.equal((await projects.json()).length, 1)
  const requested: string[][] = []
  const actual = process.env.AIBO_ORCA_TEST_WORKTREE
  const host = actual
    ? await orcaHost(actual)
    : await orcaHost('path:/isolated', async (...a) => {
        requested.push(a)
        if (a[0] === 'worktree') return { worktree: { id: '123', path: '/isolated' } }
        if (a[1] === 'create') return { terminal: { handle: 'term_owned', worktreeId: '123' } }
        if (a[1] === 'read')
          return { terminal: { handle: 'term_owned', status: 'running', tail: ['AIBO-TEST-42'] } }
        if (a[1] === 'send') return { send: { handle: 'term_owned', accepted: true } }
        return { close: {} }
      })
  const socket = pair(origin, key, p, host)
  try {
    await once(socket, 'open')
    const api = owner.api
    const session = await api(root, 'POST', {})
    try {
      assert.equal((await api(root))[0].id, session.id)
      await api(root + '/' + randomUUID(), 'GET', undefined, 404)
      const input = root + '/' + session.id + '/input'
      await api(input, 'POST', { text: 'pwd' })
      await api(input, 'POST', { text: 'pwd\nls' }, 400)
      const sample = { text: "printf 'AIBO-TEST-%s\\n' 42", enter: true }
      const { approvalId } = await api(input, 'POST', sample, 409)
      const approvals = await api(base + '/approvals')
      assert.equal(approvals[0].id, approvalId)
      assert.ok(!JSON.stringify(approvals).includes('AIBO-TEST-'))
      assert.ok(!requested.flat().some((x) => x.includes('printf')))
      await api(base + '/approvals/' + approvalId, 'POST', { decision: 'approve' })
      await api(input, 'POST', { ...sample, text: 'printf something-else', approvalId }, 403)
      await api(input, 'POST', { ...sample, approvalId })
      await api(input, 'POST', { ...sample, approvalId }, 403)
      let screen
      for (let n = 0; n < 10; n++) {
        screen = await api(root + '/' + session.id)
        if (screen.text.includes('AIBO-TEST-42')) break
        await delay(450)
      }
      assert.ok(screen.text.includes('AIBO-TEST-42'), 'expected an actual rendered result')
      assert.equal((await api(root + '/' + session.id + '?cursor=' + screen.cursor)).text, '')
      for (const key of ['arrowUp', 'arrowDown', 'tab', 'ctrlC']) await api(input, 'POST', { key })
      if (!actual) assert.equal(requested.flat().filter((x) => x.includes('printf')).length, 1)
      if (actual) {
        const answer = await api(project + '/instructions', 'POST', {
          id: randomUUID(),
          projectId: p,
          prompt: 'git status'
        })
        assert.ok(answer.text.includes('## '))
        t.diagnostic(
          'Orca host rendered the marker, handled four keys and returned git status for the paired worktree'
        )
      }
    } finally {
      await host({ op: 'close', id: session.id })
      assert.deepEqual(await api(root), [])
    }
  } finally {
    socket.terminate()
  }
})
