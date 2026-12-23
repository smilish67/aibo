import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test, type TestContext } from 'node:test'
import { live } from '../../apps/core/test/live.ts'
import { installAssistant } from '../../apps/core/src/assistant/index.ts'
import { installBrowser } from '../../apps/core/src/browser/index.ts'
import { installDesk } from '../../apps/core/src/desk/index.ts'
import { installWork } from '../../apps/core/src/work/index.ts'
import {
  authAnchor,
  checkStageModel,
  startStageModel,
  syntheticSelection,
  syntheticVoice
} from './stage-model.ts'

/** The allowed site of a scene, with a page that asks for a login. */
async function site(t: TestContext) {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html;charset=utf-8')
    res.end('<!doctype html><title>login</title><input type="password">')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as { port: number }
  return 'http://127.0.0.1:' + port
}

async function setup(t: TestContext, scene?: Parameters<typeof startStageModel>[0]) {
  for (const key of Object.keys(process.env))
    if (key.startsWith('AIBO_MODEL') || key === 'AIBO_DESKTOP_TOKEN') delete process.env[key]
  process.env.AIBO_BROWSER_ORIGINS = await site(t)
  if (scene) {
    const { env, server } = await startStageModel(scene)
    t.after(() => {
      server.close()
    })
    Object.assign(process.env, env)
    for (const [body, headers, status] of [
      [{ model: 'wrong', stream: true, tools: [], messages: [{ role: 'user' }] }, {}, 400],
      [{ model: env.AIBO_MODEL, stream: true, messages: [{ role: 'user' }] }, {}, 400],
      [{}, { authorization: 'Bearer foreign' }, 403]
    ] as const) {
      const refused = await fetch(env.AIBO_MODEL_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
      })
      assert.equal(refused.status, status)
    }
  }
  const app = await live(t, [installDesk, installWork, installBrowser, installAssistant])
  const api = (path: string, body?: object) => app.owner.api(path, body ? 'POST' : 'GET', body)
  /** A turn as the app sends it, with what it showed on the way. */
  async function turn(prompt: string, blockIds: string[] = [], cookie = app.owner.cookie) {
    const id = randomUUID()
    const response = await fetch(app.origin + app.project + '/instructions', {
      method: 'POST',
      headers: {
        origin: app.origin,
        cookie,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ id, projectId: app.p, prompt, blockIds })
    })
    assert.equal(response.status, 200)
    const frames = (await response.text())
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    const shown = frames.filter((f) => f.type === 'show').map((f) => f.link.id)
    return { text: frames.at(-1).result.text as string, shown }
  }
  return { ...app, api, turn }
}

for (const scene of ['issue', 'voice'] as const) {
  test(scene + ' makes one session that waits for a sign-in, then repeats its turn', async (t) => {
    const { api, base, project, p, create, turn } = await setup(t, scene)
    const issue = await api(project + '/issues', { title: '음성 시험' })
    assert.equal(issue.issueKey, 'DR-1')
    const anchor = await authAnchor(api, base, p, scene)
    const phone = await create()
    checkStageModel((await phone.api(base + '/assistant/read-access')).provider, scene)
    for (const prompt of [randomUUID(), '시험용 인증 세션']) {
      const reply = await turn(prompt, [], phone.cookie)
      assert.equal(reply.text, syntheticVoice)
      assert.deepEqual(reply.shown, scene === 'issue' ? [issue.id] : [])
    }
    assert.deepEqual(
      (await api(project + '/anchors')).map((a: { id: string }) => a.id),
      [anchor.id]
    )
  })
}

test('selection reads the chosen card and opens it', async (t) => {
  const { api, base, project, turn } = await setup(t, 'selection')
  checkStageModel((await api(base + '/assistant/read-access')).provider, 'selection')
  const card = await api(project + '/board', {
    cardType: 'material',
    payload: { title: '시험 자료', text: '본문' }
  })
  const reply = await turn(randomUUID(), [card.id])
  assert.equal(reply.text, syntheticSelection)
  assert.deepEqual(reply.shown, [card.id])
})

test('a missing or unexpected model stops the runner before anything is made', async (t) => {
  const { api, base, project, p, turn } = await setup(t)
  await assert.rejects(authAnchor(api, base, p, 'issue'), /No model selected/)
  assert.throws(() => checkStageModel('example.invalid · synthetic-stage-issue', 'issue'), /Refusing/)
  assert.throws(() => checkStageModel('127.0.0.1:1234 · synthetic-stage-voice', 'issue'), /Refusing/)
  const reply = await turn(randomUUID())
  assert.deepEqual(reply.shown, [])
  assert.deepEqual(await api(project + '/anchors'), [])
})
