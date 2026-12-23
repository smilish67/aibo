import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { live } from '../../apps/core/test/live.ts'
import { installAssistant } from '../../apps/core/src/assistant/index.ts'
import { installDesk } from '../../apps/core/src/desk/index.ts'
import { installWork } from '../../apps/core/src/work/index.ts'
import {
  authAnchor,
  checkPlanner,
  startPlanner,
  syntheticSelection,
  syntheticVoice
} from './planner-fixture.ts'

async function setup(t: TestContext, scene?: Parameters<typeof startPlanner>[0]) {
  for (const key of Object.keys(process.env))
    if (key.startsWith('AIBO_MODEL') || key === 'AIBO_DESKTOP_TOKEN') delete process.env[key]
  if (scene) {
    const { env, server } = await startPlanner(scene)
    t.after(() => {
      server.close()
    })
    Object.assign(process.env, env)
    const wrong = await fetch(env.AIBO_MODEL_URL, {
      method: 'POST',
      body: JSON.stringify({ model: 'wrong', tools: [], messages: [{ role: 'user' }] })
    })
    assert.equal(wrong.status, 400)
  }
  const app = await live(t, [installDesk, installWork, installAssistant])
  const api = (path: string, body?: object) => app.owner.api(path, body ? 'POST' : 'GET', body)
  return { ...app, api }
}

for (const scene of ['issue', 'voice'] as const) {
  test(
    scene + ' uses one saved auth anchor and the same read-only plan for unrelated turns',
    async (t) => {
      const { api, base, project, p, create } = await setup(t, scene)
      const issue = await api(project + '/issues', { title: '음성 시험' })
      assert.equal(issue.issueKey, 'DR-1')
      const anchor = await authAnchor(api, base, p, scene)
      const phone = await create()
      checkPlanner((await phone.api(base + '/assistant/read-access')).provider, scene)
      for (const prompt of [randomUUID(), '시험용 인증 세션']) {
        const reply = await phone.api(project + '/instructions', 'POST', {
          id: randomUUID(),
          projectId: p,
          prompt
        })
        assert.equal(reply.text, syntheticVoice)
        assert.equal(reply.anchorId, undefined)
        assert.equal(reply.links?.[0]?.id, scene === 'issue' ? issue.id : undefined)
      }
      assert.deepEqual(
        (await api(project + '/anchors')).map((a: { id: string }) => a.id),
        [anchor.id]
      )
    }
  )
}

test('selection uses Core review and show on the saved card', async (t) => {
  const { api, base, project, p, ctx } = await setup(t, 'selection')
  checkPlanner((await api(base + '/assistant/read-access')).provider, 'selection')
  const card = await api(project + '/board', {
    cardType: 'material',
    payload: { title: '시험 자료', text: '본문' }
  })
  const publish = t.mock.method(ctx.security, 'publish')
  const id = randomUUID()
  const reply = await api(project + '/instructions', {
    id,
    projectId: p,
    prompt: randomUUID(),
    blockIds: [card.id]
  })
  assert.equal(reply.text, syntheticSelection)
  assert.equal(reply.links[0].id, card.id)
  assert.ok(
    publish.mock.calls.some(
      ({ arguments: [, event] }) =>
        event.type === 'aibo:spotlight' && event.requestId === id && event.blockId === card.id
    )
  )
})

test('missing or unexpected model stops the runner before setup', async (t) => {
  const { api, base, project, p } = await setup(t)
  await assert.rejects(authAnchor(api, base, p, 'issue'), /No model selected/)
  assert.throws(() => checkPlanner('example.invalid · synthetic-stage-issue', 'issue'), /Refusing/)
  assert.throws(() => checkPlanner('127.0.0.1:1234 · synthetic-stage-voice', 'issue'), /Refusing/)
  const reply = await api(project + '/instructions', {
    id: randomUUID(),
    projectId: p,
    prompt: randomUUID()
  })
  assert.equal(reply.links[0].kind, 'settings')
  assert.equal(reply.anchorId, undefined)
  assert.deepEqual(await api(project + '/anchors'), [])
})
