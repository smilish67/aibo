import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { standIn } from './stand-in-endpoint.ts'

const modules = [installCharacters, installDesk, installDesktop, installAssistant]
const request = (projectId: string) => ({ id: randomUUID(), projectId, blockIds: [], prompt: '안녕' })

test(
  'F2: a PC whose owner switched the model off says so and where to choose one',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-off-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const { owner, base, project, p } = await live(t, modules)
    const { settings, character } = await owner.api(base + '/desktop')
    await owner.api(base + '/desktop', 'PUT', {
      settings: { ...settings, brain: { agent: 'off', host: 'local' } },
      character
    })
    const answer = await owner.api(project + '/instructions', 'POST', request(p))
    assert.equal(answer.text, '아직 연결된 에이전트가 없어서 대답할 수 없어요. 먼저 하나 연결해 주세요.')
    assert.deepEqual(answer.links, [{ kind: 'settings', page: 'brain', label: '에이전트 연결하기' }])
    const [kept] = await owner.api(project + '/conversation')
    assert.deepEqual([kept.prompt, kept.text], ['안녕', answer.text])
  }
)

test('F2: a server without a model says who has to connect one', async (t) => {
  const { asked } = await standIn(t)
  delete process.env.AIBO_MODEL_URL
  const { owner, project, p } = await live(t, modules)
  const answer = await owner.api(project + '/instructions', 'POST', request(p))
  assert.equal(answer.text, '연결된 모델이 없어요. 서버를 관리하는 분이 모델을 연결해야 해요.')
  assert.deepEqual(answer.links ?? [], [])
  const [kept] = await owner.api(project + '/conversation')
  assert.equal(kept.text, answer.text)
  assert.equal(asked.length, 0)
})

test('news has nobody to tell it without a model', async (t) => {
  await standIn(t)
  delete process.env.AIBO_MODEL_URL
  const { owner, project } = await live(t, modules)
  const refused = await owner.api(
    project + '/companion',
    'POST',
    { action: 'news', id: randomUUID() },
    409
  )
  assert.equal(refused.code, 'companion_unavailable')
})
