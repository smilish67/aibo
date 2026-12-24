// Runs explicitly against the installed AGY CLI. Default: no prompts.
// --generate sends exactly two synthetic requests on the successful path.
// Never read an existing Aibo account, character, file or conversation.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../apps/core/db/connect.ts'
import { createApp } from '../../apps/core/src/app.ts'
import { installSecurity } from '../../apps/core/src/security/index.ts'
import { installDesktop } from '../../apps/core/src/desktop/index.ts'
import { askAibo } from '../../apps/core/src/agents/aibo.ts'
import { defaultModel } from '../../apps/core/src/agents/choice.ts'
import { installAssistant } from '../../apps/core/src/assistant/index.ts'
import { installCharacters } from '../../apps/core/src/characters/index.ts'
import { installStudio } from '../../apps/core/src/characters/studio.ts'

const flags = process.argv.slice(2)
assert(
  !flags.length || (flags.length === 1 && flags[0] === '--generate'),
  'Optional argument: --generate'
)
const generate = flags.length === 1
const root = await mkdtemp(join(tmpdir(), 'aibo-connection-'))
process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
delete process.env.PUBLIC_ORIGIN
const db = await connect('sqlite::memory:')
const app = await createApp(
  db,
  [
    installSecurity,
    installDesktop,
    installCharacters,
    async (ctx) => installStudio(ctx, (actor, prompt) => askAibo(ctx, actor, prompt)),
    installAssistant
  ],
  root
)

try {
  let cookie = ''
  async function api(path, payload, method = payload ? 'POST' : 'GET') {
    const response = await app.inject({
      method,
      url: '/api' + path,
      headers: { origin: 'http://127.0.0.1', host: '127.0.0.1', cookie },
      payload
    })
    if (response.statusCode !== 200) throw Error('Core returned HTTP ' + response.statusCode)
    if (!cookie) cookie = response.headers['set-cookie'].split(';')[0]
    return response.json()
  }
  await api('/auth/register', {
    email: randomUUID() + '@example.invalid',
    password: randomUUID(),
    name: '검수'
  })
  const [space] = await api('/workspaces')
  const path = '/workspaces/' + space.id
  const config = path + '/desktop'
  const prefs = await api(config)
  const agent = prefs.machines.find((m) => m.id === 'local' && m.agents.includes('agy'))
  assert(agent, 'Install AGY locally and sign in first')
  const brain = { agent: 'agy', model: defaultModel, host: agent.id }
  const settings = { ...prefs.settings, brain, session: { agent: 'shell' } }
  await api(config, { settings, character: prefs.character }, 'PUT')
  const check = (choice) => api(config + '/brain/check', choice)
  assert.equal(
    (await check({ ...brain, model: 'aibo-unavailable-' + randomUUID() })).status,
    'unsupported_model'
  )
  assert.equal((await check(brain)).status, 'ready')
  assert.deepEqual((await api(config)).settings, settings)
  console.log('Connection recovered with Gemini Helium (High), the choice for work kept')
  if (generate) {
    const answer = await api(path + '/instructions', {
      id: randomUUID(),
      prompt: '한글 두 글자인 바다와 하늘을 순서대로 붙인 네 글자만 답해 줘.'
    })
    assert(
      answer.text.includes('바다하늘') && answer.text.length <= 60,
      'Short reply did not match the trial'
    )
    console.log('Short answer received through the assistant')
    // File references exercise Studio validation. No renderable assets or SDK.
    const dir = join(root, 'characters', 'trial')
    await mkdir(dir, { recursive: true })
    const binding = { expression: 'idle', motion: 'Still' }
    const manifest = {
      displayName: '검수',
      handle: 'trial',
      personaPrompt: '함께 자료를 정리한다.',
      voice: { provider: 'local-tts', voiceId: 'trial', speed: 1, pitch: 0 },
      live2d: {
        modelJsonPath: '/data/characters/trial/trial.model3.json',
        idleMotion: 'Still',
        lipSyncParam: 'Mouth'
      },
      emotionMap: {
        neutral: binding,
        thinking: binding,
        happy: binding,
        alert: binding,
        apologetic: binding
      }
    }
    const refs = {
      Moc: 'trial.moc3',
      Textures: ['trial.png'],
      Expressions: [{ Name: 'idle', File: 'e.json' }],
      Motions: { Still: [{ File: 'm.json' }] }
    }
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest))
    await writeFile(join(dir, 'trial.model3.json'), JSON.stringify({ Version: 3, FileReferences: refs }))
    await writeFile(join(dir, 'trial.moc3'), 'MOC3 marker')
    for (const name of ['trial.png', 'e.json', 'm.json']) await writeFile(join(dir, name), '{}')
    const characters = path + '/characters'
    await api(characters, { handle: 'trial' })
    const before = await api(characters)
    const draft = await api(characters + '/trial/studio/draft', {
      brief: '이름은 노을. 자료를 함께 읽고 핵심만 짧게 말하는 동료. 각 문장은 한 줄로.'
    })
    assert(
      draft.displayName.includes('노을') && draft.personaPrompt && draft.sample && draft.speechStyle
    )
    assert.deepEqual(draft.emotionMap, manifest.emotionMap)
    assert.deepEqual(await api(characters), before)
    console.log('Studio returned a compatible five-emotion draft without applying it')
  }
} finally {
  await app.close()
  await rm(root, { recursive: true, force: true })
}
