import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../src/main/store'
import { Assets } from '../src/main/assets'
import { portableProfile } from '../src/main/assets/character'
import { migratedProfile, AmadeusLink } from '../src/main/amadeus'
import { parseLocation } from '../src/main/amadeus/location'
import { contextMessages, finishReply } from '../src/main/assistant'
import { speechLine, streamText } from '../src/shared/speech'
import type { Providers } from '../src/main/providers'
import type { Hearing } from '../src/main/hearing'

test('Windows installer records are limited to one unambiguous WSL source', () => {
  const distribution = 'Ubuntu-24.04'
  const workspace = '\\\\wsl.localhost\\Ubuntu-24.04\\home\\user\\amadeus'
  assert.equal(parseLocation({ distribution, workspace }).linuxPath, '/home/user/amadeus')
  assert.equal(
    parseLocation({ distribution, workspace: workspace.replace('wsl.localhost', 'wsl$') })
      .linuxPath,
    '/home/user/amadeus'
  )
  for (const value of [
    workspace + '\\..',
    workspace + '\\x:y',
    workspace.replace('wsl.localhost', 'remote'),
    workspace + '\\',
    workspace + '/x',
    workspace.replace('Ubuntu', 'ubuntu'),
    'C:\\x'
  ]) {
    assert.throws(() => parseLocation({ distribution, workspace: value }))
  }
})
test('a local Amadeus profile has no inherited memory and stays silent until asked', async () => {
  const store = new Store(':memory:')
  try {
    const profile = store.newProfile(migratedProfile('테스트', 'local', null, 'ja'))
    assert.equal(profile.memory, '')
    assert.equal(profile.voice.enabled, false)
    assert.equal(portableProfile(profile).voice.engine, 'system')
    const mock = new AmadeusLink(
      store,
      new Assets(store),
      {} as Providers,
      { disconnectAmadeus: async () => {} } as unknown as Hearing,
      () => {}
    )
    await assert.rejects(mock.invoke('amadeus:apply', { name: profile.name, approved: true }))
    await assert.rejects(mock.invoke('amadeus:disconnect-voice', { approved: false }))
    await mock.invoke('amadeus:disconnect-voice', { approved: true })
    assert.equal(store.profile(profile.id).voice.engine, 'system')
  } finally {
    store.close()
  }
})
test('spoken text is limited to the selected language and excluded from future messages', () => {
  const store = new Store(':memory:')
  try {
    const who = store.newProfile(migratedProfile('비서', 'local', null, 'ja'))
    const ctx = {
      who,
      people: [who],
      settings: store.settings,
      events: [],
      now: Date.now(),
      files: []
    }
    const body = '반가워요!'
    const speech = '会えてうれしいです。'
    const raw = body + '\n[speech:ja] ' + speech + '\n[mood:wave]'
    const result = finishReply(raw, who.voice)
    assert.deepEqual(result, { body, speech, speechLanguage: 'ja', mood: 'wave' })
    const message = store.append(store.activeChat, { ...result, sender: who.id, role: 'assistant' })
    assert.equal(speechLine(message, who.voice), speech)
    assert.equal(speechLine(message, { ...who.voice, language: 'en-US' }), '')
    assert.equal(speechLine(message, { ...who.voice, engine: 'system' }), body)
    assert.equal(finishReply(raw.replace(speech, '한국어 문장'), who.voice).speech, undefined)
    assert.equal(finishReply(raw.replace('ja', 'en'), who.voice).speech, undefined)
    assert.equal(
      finishReply(raw.replace(speech, speech + 'https://example.com'), who.voice).speech,
      undefined
    )
    for (const n of [1, 3, 7, 11, 18, raw.length])
      assert.equal(streamText(raw.slice(0, body.length + 1 + n)), body)
    const sent = contextMessages(ctx, '다음', [message])
    assert.match(sent[0].content, /\[speech:ja\]/)
    assert.equal(sent[1].content, body)
    assert.doesNotMatch(contextMessages(ctx, '다음', [], '검토')[0].content, /\[speech:ja\]/)
  } finally {
    store.close()
  }
})
