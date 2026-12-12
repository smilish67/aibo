/** Explicit local compatibility probe. Nothing is sent and temporary copies are erased at exit. */
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'

assert.equal(process.platform, 'win32')
assert.equal(
  process.env.AIBO_CHECK_AMADEUS,
  '1',
  'Run only with a trusted, licensed local installation.'
)
const executablePath = process.env.AIBO_EXECUTABLE
assert.ok(executablePath)
const profile = await mkdtemp(path.join(tmpdir(), 'aibo-test-link-'))
const problems = []
let app, page
const ipc = (op, input) => page.evaluate(([k, data]) => window.aibo.invoke(k, data), [op, input])
async function start() {
  app = await electron.launch({
    executablePath,
    args: ['--disable-gpu'],
    env: {
      ...process.env,
      ORCA_BACKGROUND_LAUNCH: '1',
      AIBO_TEST: '1',
      AIBO_PAINT: '1',
      AIBO_PROFILE: profile
    }
  })
  page = await app.firstWindow()
  page.on('pageerror', () => problems.push('page error'))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) problems.push('network request')
  })
  await page.locator('.sidebar').waitFor()
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((w) => w.isVisible())
    ),
    false
  )
}
async function end() {
  if (!app) return
  const running = app.process()
  const exit = new Promise((resolve) => running.once('exit', resolve))
  await ipc('window:quit').catch(() => {})
  await Promise.race([
    exit,
    new Promise((_, reject) => setTimeout(() => reject(Error('Quit timed out')), 10000).unref())
  ])
  await app.close().catch(() => {})
  app = null
  assert.equal(running.exitCode, 0)
}
try {
  await start()
  const state = await ipc('app:state')
  assert.equal(state.profiles.length, 3)
  await ipc('settings:save', { ...state.settings, motion: 'reduced' })
  assert.equal((await ipc('amadeus:status')).present, true)
  assert.equal((await ipc('amadeus:status')).voiceEnabled, false)
  const options = {
    name: '테스트 비서',
    appearance: true,
    agent: true,
    microphone: true,
    speaker: 'ja',
    approved: true
  }
  await assert.rejects(ipc('amadeus:apply', { token: randomUUID(), ...options }))
  const review = await ipc('amadeus:prepare')
  console.log('Local components available', !!review.avatar, review.agent, review.speech)
  assert.ok(review.avatar && review.agent && review.speech)
  await ipc('amadeus:cancel')
  await assert.rejects(ipc('amadeus:apply', { token: review.token, ...options }))
  await page.locator('.sidebar button[title="설정"]').click()
  await page.getByRole('button', { name: '가져올 항목 확인' }).click()
  await page.getByLabel('가져올 캐릭터 이름').fill(options.name)
  const form = page.locator('.amadeus-link')
  for (const c of await form.getByRole('checkbox').all()) await c.check()
  await form.getByLabel('가져올 목소리').selectOption('ja')
  await form.getByRole('button', { name: '승인하고 연결' }).click()
  await page.locator('.view[data-view=chat],.amadeus-link [role="alert"]').first().waitFor()
  console.log(
    'Checked profile count',
    (await ipc('app:state')).profiles.length,
    'errors',
    problems.length
  )
  assert.equal(
    await page
      .locator('.amadeus-link [role="alert"]')
      .first()
      .textContent({ timeout: 350 })
      .catch(() => null),
    null
  )
  const saved = await ipc('amadeus:status')
  assert.equal(saved.name, options.name)
  assert.equal(saved.voiceEnabled, true)
  await end()
  await start()
  const s = await ipc('app:state')
  const person = s.profiles.find((c) => c.id === saved.profile)
  assert.equal(person.id, s.active)
  assert.equal(person.asset?.kind, 'live2d')
  assert.equal(s.core, true)
  assert.equal(s.settings.motion, 'reduced')
  assert.equal(person.memory, '')
  assert.equal(person.voice.engine, 'amadeus')
  assert.equal(person.voice.enabled, false)
  assert.equal(s.providers.find((p) => p.id === person.providerId)?.cli, 'agy')
  assert.equal(s.chats.find((c) => c.id === s.activeChat).providerId, person.providerId)
  assert.equal(s.schedule.length, 0)
  assert.equal(s.call, false)
  assert.equal((await ipc('hearing:status')).mode, 'amadeus')
  const again = await ipc('amadeus:prepare')
  const update = await ipc('amadeus:apply', { token: again.token, ...options })
  assert.equal(update.id, person.id)
  assert.equal(update.warning, '')
  assert.equal((await ipc('asset:list')).length, 1)
  assert.equal((await ipc('app:state')).providers.length, 1)
  await ipc('amadeus:disconnect-voice', { approved: true })
  assert.equal((await ipc('hearing:status')).mode, 'off')
  assert.equal(
    (await ipc('app:state')).profiles.find((c) => c.id === person.id).voice.engine,
    'system'
  )
  assert.equal((await ipc('amadeus:status')).voiceEnabled, false)
  await end()
  assert.deepEqual(problems, [])
  console.log(
    'Amadeus check passed · consent, import, restart, reuse and disconnect. No conversation, device or account actions.'
  )
} finally {
  await app?.close().catch(() => {})
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 450 })
}
