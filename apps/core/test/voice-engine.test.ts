import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { mountCharacter } from './character-files.ts'
import { fakeVoice } from './fake-voice.ts'
import { live } from './live.ts'

test('the words never wait for the voice to load', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'aibo-voice-'))
  const engine = await fakeVoice(home)
  const before = { HOME: process.env.HOME, AIBO_DESKTOP_TOKEN: process.env.AIBO_DESKTOP_TOKEN }
  Object.assign(process.env, { HOME: home, AIBO_DESKTOP_TOKEN: randomBytes(32).toString('hex') })
  t.after(async () => {
    for (const [name, value] of Object.entries(before))
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    await rm(home, { recursive: true, force: true })
  })
  const { owner, base, data, origin } = await live(t, [
    installCharacters,
    installDesktop,
    installAssistant
  ])
  await mountCharacter(data, 'sora')
  await owner.api(base + '/characters', 'POST', { handle: 'sora' })
  await owner.api(base + '/assistant/speaking', 'PUT', { language: 'ja', subtitles: 'both' })
  const act = (action: string, status = 200) =>
    owner.api(base + '/voice/engine', 'POST', { action }, status)
  async function speak() {
    const response = await fetch(origin + base + '/voice/speak', {
      method: 'POST',
      headers: { cookie: owner.cookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ handle: 'sora', text: 'おかえり。', sessionId: randomUUID() })
    })
    const text = await response.text()
    return response.ok ? 'spoken' : JSON.parse(text).code
  }
  const asked = async () => (await readFile(join(engine, 'asked'), 'utf8')).length
  async function until(expected: string) {
    for (let i = 0; i < 200; i++) {
      const now = await speak()
      if (now === expected) return
      assert.equal(now, 'voice_waking')
      await sleep(15)
    }
    assert.fail('never ' + expected)
  }

  assert.deepEqual(await act('connect'), { connected: true })
  const health = await owner.api(base + '/voice/health')
  assert.deepEqual([health.engine, health.speaks], [true, true])

  // Three sentences come before it is ready. Each is refused at once, and they load it only once.
  assert.deepEqual([await speak(), await speak(), await speak()], Array(3).fill('voice_waking'))
  await writeFile(join(engine, 'loaded'), '')
  await until('spoken')
  assert.equal(await asked(), 1)
  // Once it can speak, it goes on while something else is made ready.
  await writeFile(join(engine, 'busy'), '')
  const more = act('prepare')
  while ((await asked()) < 2) await sleep(5)
  assert.equal(await speak(), 'spoken')
  await rm(join(engine, 'busy'))
  await more

  // One that does not load is given up. Then another voice of the PC may speak, if there is one.
  await act('forget')
  await writeFile(join(engine, 'broken'), '')
  await act('connect')
  await until('voice_language_missing')
  const tries = await asked()
  assert.equal(await speak(), 'voice_language_missing')
  assert.equal(await asked(), tries, 'it is not tried again with every sentence')
  await act('prepare', 503)
})
