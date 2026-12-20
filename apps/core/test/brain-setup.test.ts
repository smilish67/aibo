import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import type { DesktopStatus } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { fixture } from './fixture.ts'
import { installDesktop, localAnswer } from '../src/desktop/index.ts'
import { terminal } from '../src/desktop/host.ts'
import { defaultModel } from '../src/desktop/brain.ts'

// POSIX mock executables only. Never enumerate a Windows user's distributions.
test(
  'desktop discovery, catalog, profile and session defaults',
  { skip: process.platform === 'win32' },
  async (t) => {
    const previous = process.env
    const home = previous.HOME
    const data = await mkdtemp(join(tmpdir(), 'aibo-discovery-'))
    // os.homedir also reads the native environment, independent of the JS object.
    previous.HOME = data
    process.env = {
      HOME: data,
      PATH: data,
      TMPDIR: data,
      AIBO_DESKTOP_TOKEN: randomBytes(32).toString('hex')
    }
    const { app, base, ctx, actor, db, w } = await fixture(t, [installDesktop], data)
    t.after(async () => {
      process.env = previous
      if (home === undefined) delete process.env.HOME
      else process.env.HOME = home
      await rm(data, { recursive: true, force: true })
    })
    const url = base + '/desktop'
    const read = async (refresh = false): Promise<DesktopStatus> => {
      const response = await app.inject({ url: url + (refresh ? '?refresh=1' : '') })
      assert.equal(response.statusCode, 200)
      return response.json()
    }
    const put = (settings: object, character: string) =>
      app.inject({ method: 'PUT', url, payload: { settings, character } })
    const blank = await read(true)
    assert.equal(blank.configured, false)
    assert.deepEqual(blank.machines[0].agents, [])
    assert.deepEqual(blank.settings.brain, { agent: 'off', host: 'local' })
    assert.deepEqual(blank.settings.session, { agent: 'shell' })
    assert.equal(await localAnswer(ctx, actor, ''), null)
    const agy = join(data, 'agy')
    await writeFile(
      agy,
      `#!/bin/sh
[ "$#" = 1 ] && [ "$1" = models ] && [ -z "$AIBO_DESKTOP_TOKEN" ] || exit 1
printf ' gemini-4-neon-high  \\t Gemini Neon (High) \\r\\nblank\\t  \\nextra\\tName\\tignored\\n--flag\\tInvalid\\nfoo:low\\tLow\\nfoo:low\\tLow\\n'
`,
      { mode: 0o700 }
    )
    await writeFile(join(data, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    const first = await read(true)
    const neon = { agent: 'agy', model: 'gemini-4-neon-high' }
    assert.deepEqual(first.settings.brain, { ...neon, host: 'local' })
    assert.deepEqual(first.settings.session, neon)
    const list = url + '/models?host=local'
    assert.deepEqual((await app.inject({ url: list })).json(), [
      { id: defaultModel, name: 'Gemini Neon (High)' },
      { id: 'foo:low', name: 'Low' }
    ])
    const preferences: DesktopStatus['settings'] = {
      ...first.settings,
      brain: { agent: 'codex', host: 'local' },
      session: { agent: 'agy', model: 'foo:low' }
    }
    assert.equal((await put(preferences, first.character)).statusCode, 200)
    assert.deepEqual((await read()).settings, preferences)
    for (const bad of [
      { ...preferences, brain: { ...first.settings.brain, model: 'retired' } },
      { ...preferences, session: { agent: 'agy' as const, model: 'not-in-catalog' } }
    ]) {
      const denied = await put(bad, first.character)
      assert.equal(denied.statusCode, 422)
      assert.deepEqual((await read()).settings, preferences)
    }
    assert.deepEqual((await terminal('local', data, preferences.session)).args, ['--model', 'foo:low'])
    assert.equal(
      (await put({ ...preferences, session: { agent: 'codex', model: '--unsafe' } }, first.character))
        .statusCode,
      400
    )
    await db.rows(sql`INSERT INTO characters(id, workspace_id, name, handle, model_mount_path, tts_voice_id,
    tts_config_json, persona_prompt, emotion_map_json, manifest_json, is_active)
    VALUES ('sample', ${w}, '봄', 'spring', '', '', '{}', 'persona', '{}', '{}', 1)`)
    assert.equal((await put(preferences, first.character)).statusCode, 409)
    assert.deepEqual((await read()).settings.brain, first.settings.brain)
    assert.equal((await put({ ...preferences, brain: blank.settings.brain }, 'spring')).statusCode, 200)
    assert.equal(await localAnswer(ctx, actor, ''), null)
    assert.deepEqual(await db.one(sql`SELECT name, persona_prompt FROM characters WHERE is_active=1`), {
      name: '봄',
      persona_prompt: 'persona'
    })
    await db.rows(sql`UPDATE characters SET is_active=0 WHERE id='sample'`)
    assert.deepEqual((await read()).settings, preferences)
    await unlink(agy)
    await assert.rejects(terminal('local', data, first.settings.session), { code: 'missing_tool' })
    assert.equal((await app.inject({ url: list })).statusCode, 422)
    assert.deepEqual((await read(true)).machines[0].agents, ['codex'])
    assert.equal((await put(preferences, first.character)).statusCode, 422)
    assert.equal((await put(blank.settings, first.character)).statusCode, 200)
    actor.role = 'member'
    assert.equal((await app.inject({ url: list })).statusCode, 403)
  }
)
