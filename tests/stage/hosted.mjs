// Optional acceptance test against an isolated instance of the built Core image.
// Uses a real externally mounted model, GPU worker and, when configured, an Orca test shell.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { orcaHost, pair } from '../../scripts/orca.ts'
import { throughLab } from './lab-transport.mjs'
import { startVerification, verificationSite as site } from './verification.mjs'
import { firstUse } from './onboard.mjs'

const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 }).trim()
const handle = process.env.TEST_CHARACTER ?? 'amadeus'
const volume = process.env.TEST_CHARACTER_VOLUME ?? 'aibo_characters'
const worker = process.env.AIBO_VOICE_NETWORK ?? 'aibo_voice'
const image = process.env.AIBO_STAGE_IMAGE ?? 'aibo-aibo-core'
const target = process.env.AIBO_ORCA_TEST_WORKTREE
const preview = process.env.AIBO_PREVIEW === '1'
const spokenIssue = process.env.AIBO_SPEECH_SPOTLIGHT === '1'
const lab = process.env.AIBO_TEST_LAB
const ip = process.env.AIBO_TEST_IP
if (lab) {
  assert.match(lab, /^aibo-check-[a-f0-9]{10}$/)
  assert.equal(ip, docker('exec', lab + '-server', 'tailscale', 'ip', '-4'))
}
const folder = await mkdtemp(join(tmpdir(), 'aibo-qa-'))
const capture = process.env.AIBO_SHOTS
const shots = []
const logs = []
docker('volume', 'inspect', volume)
const cid = docker(
  'run',
  '--rm',
  '--init',
  '-d',
  '--read-only',
  '--cap-drop',
  'ALL',
  '--security-opt',
  'no-new-privileges=true',
  ...(lab
    ? ['--network', 'container:' + lab + '-server']
    : ['--network', worker, '--network', 'aibo_default']),
  '--tmpfs',
  '/tmp:mode=1777,exec',
  '--tmpfs',
  '/data:uid=1000,gid=1000,mode=0700',
  '--shm-size',
  '512m',
  '-u',
  '1000:1000',
  '--mount',
  'type=volume,source=' + volume + ',target=/data/characters,readonly',
  ...(preview
    ? [
        '--mount',
        'type=bind,source=' +
          resolve('.cache/mobile-preview') +
          ',target=/aibo/apps/mobile/dist,readonly'
      ]
    : []),
  ...(lab ? [] : ['-p', '127.0.0.1::4310']),
  '-e',
  'AIBO_BROWSER_ORIGINS=' + site,
  '-e',
  'DATABASE_URL=sqlite::memory:',
  '-e',
  'DATA_ROOT=/data',
  '-e',
  'HOST=' + (lab ? ip : '0.0.0.0'),
  '-e',
  'VOICE_URL=http://aibo-voice-worker:8000',
  image
)
let browser, socket, host, tunnel
try {
  if (lab) tunnel = await throughLab(lab, ip)
  const address = tunnel?.address ?? 'http://' + docker('port', cid, '4310/tcp')
  for (let i = 0; i < 90; i++) {
    if (
      await fetch(address + '/health')
        .then((res) => res.ok)
        .catch(() => false)
    )
      break
    await delay(250)
  }
  const confirmed = await startVerification(docker, cid)
  const credentials = {
    email: randomUUID() + '@example.invalid',
    password: randomBytes(18).toString('hex')
  }
  let cookie = ''
  async function call(url, body, method = body ? 'POST' : 'GET') {
    const r = await fetch(address + url, {
      method,
      headers: { origin: address, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body && JSON.stringify(body)
    })
    if (!r.ok) throw Error(url + ' ' + r.status + ' ' + (await r.json()).code)
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    return r
  }
  const api = async (...args) => (await call(...args)).json()
  // Use the same first-run path as the person opening the desktop app.
  await firstUse(address, credentials, handle)
  await api('/api/auth/login', credentials)
  const w = (await api('/api/workspaces'))[0].id
  const base = '/api/workspaces/' + w
  const [project] = await api(base + '/projects')
  assert.equal(project.keyPrefix, 'DR')
  const p = project.id
  const root = base + '/projects/' + p
  assert.ok((await api(base + '/characters')).some((c) => c.active && c.manifest.handle === handle))
  await api(root + '/board', {
    cardType: 'material',
    payload: { title: '1화 자막 검수', summary: '인물별 호칭과 자막 길이를 확인해요.' }
  })
  await api(root + '/board', {
    cardType: 'material',
    payload: { title: '표기 원칙', summary: '지명은 제작진이 확정한 표기로 통일해요.' }
  })
  if (spokenIssue) await api(root + '/issues', { title: '첫 장면의 자막과 목소리가 맞는지 검토하기' })
  const sound = await call(base + '/voice/speak', {
    sessionId: randomUUID(),
    text: spokenIssue ? '지금 남은 이슈를 확인해 주세요.' : '안녕하세요. 오늘 회의 일정을 확인합니다.',
    handle,
    emotion: 'neutral'
  })
  const pcm = (await sound.text())
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
    .filter((r) => r.type === 'voice:audio')
    .map((r) => Buffer.from(r.data, 'base64'))
  const wav = Buffer.concat([pcm[0].subarray(0, 44), ...pcm.map((chunk) => chunk.subarray(44))])
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.writeUInt32LE(wav.length - 44, 40)
  const mic = join(folder, 'speech.wav')
  await writeFile(mic, wav, { mode: 0o600 })
  browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-unsafe-swiftshader',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--use-file-for-fake-audio-capture=' + mic + '%noloop'
    ]
  })
  async function login(mobile) {
    const context = await browser.newContext({
      baseURL: address,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1470, height: 915 },
      hasTouch: mobile,
      isMobile: mobile,
      locale: 'ko-KR'
    })
    const session = await context.request.post('/api/auth/login', { data: credentials })
    assert.equal(session.status(), 200)
    const { deviceId } = await session.json()
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', (err) => logs.push(err.message.slice(0, 150)))
    page.on('console', (msg) => {
      if (
        msg.type() === 'error' &&
        /content security|model error|unsafe-eval|refused to|webgl.*context/i.test(msg.text())
      )
        logs.push(msg.text().slice(0, 220))
    })
    await page.goto(mobile ? '/mobile/?field=1' : '/')
    return { page, deviceId }
  }
  async function shot(page, name) {
    if (!capture) return
    await page.screenshot({ path: join(capture, name + '.png') })
    shots.push(name)
  }
  const desktop = (await login(false)).page
  const mobile = await login(true)
  const phone = mobile.page
  for (const event of ['requestfailed', 'response']) {
    phone.on(event, (item) => {
      const path = new URL(item.url()).pathname.split('/').pop()
      if (['transcribe', 'speak', 'instructions', 'health'].includes(path)) {
        if (event === 'requestfailed') {
          // Workspace initialization can supersede a readiness request once
          // the socket connects. Fail on actual transport errors.
          const why = item.failure()?.errorText
          if (path === 'health' && why === 'net::ERR_ABORTED') {
            console.log('Phone health request cancelled by the client')
            return
          }
          logs.push('Phone ' + path + ' ' + (why ?? 'transport failed'))
        } else console.log('Phone', path, item.status())
      }
    })
  }
  phone.on('websocket', (ws) => ws.on('close', () => console.log('Phone socket closed')))
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  await phone.locator('[data-stage=failed],[data-stage=ready]').first().waitFor()
  await desktop.locator('[data-stage=failed],[data-stage=ready]').first().waitFor()
  await delay(1200)
  await shot(desktop, 'mounted-desktop')
  await shot(phone, 'mounted-mobile')
  assert.equal(await desktop.locator('[data-stage=ready]').count(), 1, 'desktop mounted')
  assert.equal(await phone.locator('[data-stage=ready]').count(), 1, 'mobile mounted')
  console.log('Mounted external character in desktop + mobile')
  await desktop.close()

  // Count each actual speaking sample once. Re-reading a 1 Hz meter on a
  // shorter polling interval would include repeated and post-playback values.
  await phone.evaluate(() => {
    const meter = document.querySelector('.field-meter')
    const model = document.querySelector('.model')
    const values = []
    let count = 0
    const observer = new MutationObserver(() => {
      const match = meter.textContent.match(/대화 중 평균 [\d.]+ \((\d+)회\)/)
      if (match && Number(match[1]) > count) {
        count = Number(match[1])
        values.push({ fps: Number(model.dataset.fps), mouth: Number(model.dataset.mouth) })
      }
    })
    observer.observe(meter, { childList: true, subtree: true, characterData: true })
    window.measuredSpeech = () => {
      observer.disconnect()
      return values
    }
  })
  const micButton = button(phone, '음성 대화 시작')
  await micButton.click()
  await button(phone, '녹음 끝내기').waitFor()
  await delay(Math.floor(1500 + (1000 * (wav.length - 44)) / wav.readUInt32LE(28)))
  const transcript = phone.waitForResponse((r) => r.url().endsWith('/voice/transcribe'), {
    timeout: 50000
  })
  const speech = phone.waitForResponse((r) => r.url().endsWith('/voice/speak'), { timeout: 65000 })
  await button(phone, '녹음 끝내기').click()
  const stt = await transcript
  assert.equal(stt.status(), 200)
  const words = (await stt.json()).text
  assert.match(words, spokenIssue ? /이슈|티켓/ : /(일정|회의|확인)/)
  await shot(phone, 'transcribed')
  assert.equal((await speech).status(), 200)
  await phone.locator('p.caption').waitFor({ timeout: 20000 })
  await phone
    .getByText(/대화 중 평균/)
    .first()
    .waitFor()
  await shot(phone, 'speech')
  await phone.locator('p.caption').waitFor({ state: 'hidden', timeout: 60000 })
  const values = await phone.evaluate(() => window.measuredSpeech())
  assert.ok(values.length > 0)
  const fps = values.map((m) => m.fps)
  const measurements = {
    samples: values.length,
    min: Math.min(...fps),
    maximum: Math.max(...fps),
    average: Number((fps.reduce((a, b) => a + b, 0) / fps.length).toFixed(2)),
    peak: Math.max(...values.map((m) => m.mouth))
  }
  console.log('Browser microphone recording → GPU STT → assistant → GPU voice with Live2D', measurements)
  assert.ok(measurements.peak > 0.015)
  if (spokenIssue) {
    await phone.getByRole('complementary', { name: '이슈 상세' }).waitFor({ timeout: 30000 })
    assert.equal(await phone.locator('p.caption').count(), 0)
    await shot(phone, 'spoken-issue')
    console.log('Complete spoken issue reply → selected issue in compact work screen')
    await button(phone, '아이보').click()
    await phone.locator('[data-stage=ready]').first().waitFor()
  }
  const { anchorId } = await api(root + '/instructions', {
    id: randomUUID(),
    projectId: p,
    prompt: '실습용 페이지 확인 작업을 시작해 줘'
  })
  const anchor = { id: anchorId }
  const board = { kind: 'board', id: 'board', title: '보드' }
  await api(
    root + '/tabs',
    {
      projectId: p,
      activeTabId: 'auth',
      tabs: [
        board,
        { id: 'auth', kind: 'web', title: '본인 인증', url: site + '/check', anchorId: anchor.id }
      ]
    },
    'PUT'
  )
  const path = root + '/anchors/' + anchor.id + '/browser'
  const result = await api(path, { tabId: 'auth', deviceId: mobile.deviceId })
  assert(result.challengeId)
  await button(phone, '긴급 확인').click()
  await button(phone, '인증 승인').waitFor()
  await shot(phone, 'approval')
  await button(phone, '인증 승인').click()
  const otp = phone.getByLabel('6자리 인증 코드')
  await otp.fill(randomInt(100000, 1000000).toString())
  const posted = phone.waitForResponse((r) => r.url().includes('/api/auth/2fa/'))
  await button(phone, '코드 전송').click()
  assert.equal((await posted).status(), 200)
  assert.equal((await api(path)).state, 'injected')
  assert.equal((await api(root + '/anchors'))[0].status, 'active')
  for (let i = 0; i < 12 && confirmed() === 0; i++) await delay(150)
  assert.equal(confirmed(), 1, 'one six-digit DOM event followed by an empty field')
  console.log('Mobile approval → isolated server DOM injection → confirmed input cleared')
  if (target) {
    host = await orcaHost(target)
    const secret = docker('exec', cid, 'cat', '/data/.secrets/relay')
    socket = pair(address, secret, p, host)
    await once(socket, 'open')
    await phone.goto('/mobile/')
    await button(phone, '프로젝트').click()
    await button(phone, '오르카 터미널').click()
    await button(phone, '새 세션').click()
    const input = phone.getByLabel('명령 입력')
    await input.fill('git status --short')
    await button(phone, '명령 전송').click()
    await phone
      .getByLabel('터미널 출력')
      .filter({ hasText: /git status|git:/ })
      .waitFor()
    await input.fill('pwd')
    await button(phone, '명령 전송').click()
    await phone
      .getByLabel('터미널 출력')
      .filter({ hasText: /\/[a-zA-Z0-9._-]+\// })
      .waitFor()
    console.log('Real Orca terminal executed commands from the mobile UI')
  }
  assert.deepEqual(logs, [])
  console.log(
    'Hosted rehearsal passed. Chromium software rendering and test microphone. Screenshots:',
    shots
  )
} catch (e) {
  console.error('Host error', logs.slice(0, 5))
  throw e
} finally {
  await browser?.close()
  socket?.terminate()
  tunnel?.close()
  if (host)
    for (const { id } of await host({ op: 'list' })) await host({ op: 'close', id }).catch(() => {})
  await rm(folder, { recursive: true, force: true })
  docker('stop', '--timeout', '2', cid)
}
