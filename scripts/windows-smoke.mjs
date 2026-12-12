/** Native Windows check. Only synthetic text & pixels. No audio playback, microphone or user profile. */
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'

assert.equal(process.platform, 'win32')
const executablePath = process.env.AIBO_EXECUTABLE
assert.ok(executablePath, 'Set AIBO_EXECUTABLE to the Windows build.')
const root = await mkdtemp(path.join(tmpdir(), 'aibo-test-native-'))
const profile = path.join(root, 'profile')
const cache = process.env.AIBO_TEST_CACHE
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
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) problems.push('Unexpected network request')
  })
  await page.locator('.greeting,.scroll-log').first().waitFor()
  assert.equal(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some((w) => w.isVisible())
    ),
    false
  )
  await app.evaluate(({ dialog }, root) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    dialog.showSaveDialog = async ({ defaultPath }) => ({
      canceled: false,
      filePath: root + '\\' + defaultPath
    })
  }, root)
}
const choose = async (file) =>
  app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, file)
async function end() {
  const running = app.process()
  const exit = new Promise((resolve) => running.once('exit', resolve))
  await ipc('window:quit').catch(() => {})
  await Promise.race([
    exit,
    new Promise((_, reject) => setTimeout(() => reject(Error('Quit timed out')), 8000).unref())
  ])
  await app.close().catch(() => {})
  app = null
  assert.equal(running.exitCode, 0)
}
try {
  await start()
  const state = await ipc('app:state')
  const p = state.profiles[0]
  assert.equal(state.profiles.length, 3)
  const sentence = '안녕하세요. 아이보의 작은 작업실에 오신 것을 환영합니다.'
  const voice = await page.evaluate(async (text) => {
    const { invoke } = window.aibo
    const list = await invoke('voice:list')
    const item = list.find((v) => v.lang.toLowerCase().startsWith('ko'))
    if (!item) return 0
    const bytes = await invoke('voice:read', {
      text,
      voice: item.name,
      language: item.lang,
      rate: 1,
      pitch: 1.05
    })
    if (String.fromCharCode(...bytes.slice(0, 4)) !== 'RIFF') throw Error('Invalid WAV')
    return bytes.byteLength
  }, sentence)
  assert.ok(voice > 1000, 'Korean voice pack required for this check.')
  console.log('Korean speech synthesis, no playback · WAV bytes', voice)
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 980
    canvas.height = 180
    const g = canvas.getContext('2d')
    g.fillStyle = 'white'
    g.fillRect(0, 0, 980, 180)
    g.font = 'bold 52px "Malgun Gothic"'
    g.fillStyle = 'black'
    g.fillText('아이보 연구실', 40, 69)
    g.fillText('회의 일정 12345', 40, 146)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const filename = path.join(root, '일정.png')
  await writeFile(filename, Buffer.from(image, 'base64'))
  await choose(filename)
  const [picture] = await ipc('files:pick', { characterId: state.active })
  const ocr = await ipc('image:read', { id: picture.id, revision: picture.revision })
  assert.match(ocr.text, /12345/)
  assert.match(ocr.text, /[가-힣]/)
  console.log('Workroom · Windows OCR', ocr.text.replace(/\s+/g, ' '))
  await ipc('asset:export', { id: p.id, art: false })
  const pack = path.join(root, p.name + '.aibo')
  assert.equal((await readFile(pack)).subarray(0, 2).toString(), 'PK')
  await choose(pack)
  const result = await ipc('asset:import')
  assert.equal(result.profile.name, p.name)
  assert.equal(result.profile.providerId, 'local')
  assert.equal(result.profile.memory, undefined)
  console.log('Character export and re-import verified')
  if (cache) {
    await choose(path.resolve(cache))
    const item = await ipc('provider:install', {
      model: 'Qwen3-1.7B-Q4_K_M',
      cache: true,
      approved: true
    })
    assert.equal(item.kind, 'ondevice')
    const hearing = await ipc('hearing:install', {
      language: 'ko',
      kit: 'small',
      cache: true,
      approved: true
    })
    assert.equal(hearing.kit, 'small')
    console.log('Temporary offline Qwen3 and Whisper installs verified')
    await ipc('character:save', { id: p.id, rev: p.rev, profile: { ...p, providerId: item.id } })
    await end()
    await start()
    assert.equal((await ipc('hearing:status')).kit, 'small')
    const now = await ipc('app:state')
    assert.equal(now.profiles[0].providerId, item.id)
    const answer = async (body) => {
      await ipc('chat:send', {
        chatId: now.activeChat,
        requestId: crypto.randomUUID(),
        body,
        files: [],
        providerId: item.id
      })
      const timeout = Date.now() + 120000
      while ((await ipc('app:state')).chats.find((c) => c.id === now.activeChat).running) {
        if (Date.now() > timeout) throw Error('Offline generation timed out')
        await page.waitForTimeout(300)
      }
      const msg = (await ipc('chat:messages', { id: now.activeChat })).at(-1)
      assert.equal(msg.state, 'ready', msg.body)
      assert.match(msg.body, /[가-힣]/)
      assert.equal(msg.provider, item.id)
      console.log('Offline reply', msg.body.slice(0, 140))
      return msg
    }
    await answer('오늘 본 동물은 다람쥐야. 이 문장을 짧게 되풀이해 줘.')
    const last = await answer('내가 본 동물의 이름만 한국어로 말해 줘.')
    assert.match(last.body, /다람쥐/)
    await ipc('document:export', {
      source: 'message',
      id: last.id,
      title: '관찰 노트',
      format: 'docx'
    })
    assert.equal(
      (await readFile(path.join(root, '관찰 노트.docx'))).subarray(0, 2).toString(),
      'PK'
    )
    console.log('Restart, two model turns and document export verified')
  }
  assert.deepEqual(problems, [])
  await end()
} finally {
  if (app) await app.close().catch(() => {})
  await rm(root, { recursive: true, force: true, maxRetries: 6 })
}
