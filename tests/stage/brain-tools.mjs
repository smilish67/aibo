// Explicit live check, at most four synthetic requests. Never uses an Aibo profile.
// Run only with a local signed-in AGY installation. No prompts in default CI.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../apps/core/db/connect.ts'
import { createApp } from '../../apps/core/src/app.ts'
import { localDay } from '../../apps/core/src/apps/clock.ts'
import { installSecurity } from '../../apps/core/src/security/index.ts'
import { installDesktop } from '../../apps/core/src/desktop/index.ts'
import { installDesk } from '../../apps/core/src/desk/index.ts'
import { installWork } from '../../apps/core/src/work/index.ts'
import { defaultModel } from '../../apps/core/src/agents/choice.ts'
import { installAssistant } from '../../apps/core/src/assistant/index.ts'
import { installCharacters } from '../../apps/core/src/characters/index.ts'

assert.deepEqual(process.argv.slice(2), ['--generate'], 'Explicit --generate is required')
const directory = await mkdtemp(join(tmpdir(), 'aibo-action-test-'))
process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
delete process.env.PUBLIC_ORIGIN
const db = await connect('sqlite::memory:')
const app = await createApp(
  db,
  [installSecurity, installDesktop, installDesk, installWork, installCharacters, installAssistant],
  directory
)
try {
  let cookie = ''
  async function api(path, payload, method = payload ? 'POST' : 'GET') {
    const res = await app.inject({
      method,
      url: '/api' + path,
      headers: { origin: 'http://127.0.0.1', host: '127.0.0.1', cookie },
      payload
    })
    assert.equal(res.statusCode, 200, 'Core request failed')
    if (!cookie) cookie = res.headers['set-cookie'].split(';')[0]
    return res.json()
  }
  await api('/auth/register', {
    email: randomUUID() + '@example.invalid',
    password: randomUUID(),
    name: '검수'
  })
  const base = '/workspaces/' + (await api('/workspaces'))[0].id
  const config = await api(base + '/desktop')
  assert.ok(config.machines.some((m) => m.id === 'local' && m.agents.includes('agy')))
  const brain = { agent: 'agy', model: defaultModel, host: 'local' }
  await api(
    base + '/desktop',
    {
      settings: { ...config.settings, brain, session: { agent: 'shell' } },
      character: config.character
    },
    'PUT'
  )
  const { id: projectId } = await api(base + '/projects', { name: '검수용 인쇄물' })
  const path = base + '/projects/' + projectId
  const ask = (prompt) => api(path + '/instructions', { id: randomUUID(), projectId, prompt })
  const link = async (prompt, kind) => {
    const response = await ask(prompt)
    assert.equal(response.links?.[0]?.kind, kind, 'Expected ' + kind + ' receipt')
    return response.links[0].id
  }
  const issue = await link('표지 시안 만들기 이슈 만들어 줘', 'issue')
  const rows = await api(path + '/issues')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, '표지 시안 만들기')
  assert.equal(rows[0].id, issue)
  console.log('1 · issue created with the complete title')
  assert.equal(await link('그 이슈 마감일 내일로 잡아 줘', 'issue'), issue)
  const date = new Date(Date.parse(localDay(new Date())) + 86400000).toISOString().slice(0, 10)
  assert.equal((await api(base + '/issues/' + issue)).dueDate, date)
  console.log('2 · the prior issue has the next local deadline')
  const room = await link('인쇄팀이랑 얘기할 채널 하나 파 둘래? 이름은 종이결로 하자.', 'channel')
  assert.ok((await api(base + '/channels')).some((c) => c.id === room && c.name === '종이결'))
  console.log('3 · named channel exists')
  const sheet = await link(
    '교정 의견 모아 둘 빈 페이지 하나 마련해 줘. 제목은 “활자 메모”가 좋겠다.',
    'document'
  )
  assert.ok((await api(path + '/board')).some((c) => c.id === sheet && c.payload.title === '활자 메모'))
  console.log('4 · the editable document exists')
} finally {
  await app.close()
  await rm(directory, { recursive: true, force: true })
}
