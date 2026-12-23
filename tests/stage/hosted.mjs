// Optional acceptance test against an isolated instance of the built Core image.
// Uses an externally mounted character, GPU voice worker and optional Orca test shell.
// Assistant decisions and speech text are synthetic throughout.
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
import { authAnchor, checkStageModel, fixtureCommand, syntheticVoice } from './stage-model.ts'

const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 }).trim()
const handle = process.env.TEST_CHARACTER ?? 'amadeus'
const volume = process.env.TEST_CHARACTER_VOLUME ?? 'aibo_characters'
const worker = process.env.AIBO_VOICE_NETWORK ?? 'aibo_voice'
const image = process.env.AIBO_STAGE_IMAGE ?? 'aibo-aibo-core'
const target = process.env.AIBO_ORCA_TEST_WORKTREE
const preview = process.env.AIBO_PREVIEW === '1'
const spokenIssue = process.env.AIBO_SPEECH_SPOTLIGHT === '1'
const scene = spokenIssue ? 'issue' : 'voice'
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
        'type=bind,source=' + resolve('apps/mobile/dist') + ',target=/aibo/apps/mobile/dist,readonly'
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
  ...fixtureCommand(image, scene)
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
      redirect: 'error',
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
  if (spokenIssue) {
    const issue = await api(root + '/issues', { title: '첫 장면의 자막과 목소리가 맞는지 검토하기' })
    assert.equal(issue.issueKey, 'DR-1')
  }
  const anchor = await authAnchor(api, base, p, scene)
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
    await page.goto(mobile ? '/mobile/' : '/')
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
      if (['transcribe', 'speak', 'companion', 'health'].includes(path)) {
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

  // One value for each whole second in which she speaks: pictures drawn, and how loud she got.
  await phone.evaluate(() => {
    const figure = document.querySelector('.figure')
    const values = []
    let [frames, loud, since, on] = [0, 0, 0, true]
    requestAnimationFrame(function draw(now) {
      if (figure.dataset.activity !== 'speaking') since = 0
      else if (!since) [frames, loud, since] = [0, 0, now]
      else {
        frames++
        loud = Math.max(loud, Number(figure.style.getPropertyValue('--voice')))
        if (now - since >= 1000) {
          values.push({ fps: (frames * 1000) / (now - since), mouth: loud })
          since = 0
        }
      }
      if (on) requestAnimationFrame(draw)
    })
    window.measuredSpeech = () => {
      on = false
      return values
    }
  })
  const micButton = button(phone, '마이크 켜기')
  const selection = await phone.request.get(base + '/assistant/read-access', { maxRedirects: 0 })
  assert.equal(selection.status(), 200)
  checkStageModel((await selection.json()).provider, scene)
  console.log(
    'Synthetic assistant rehearsal. Real language understanding requires a separate live model test.'
  )
  const transcript = phone.waitForResponse((r) => r.url().endsWith('/voice/transcribe'), {
    timeout: 50000
  })
  // The phone only hands the words over. The answer is saved in the conversation.
  const turn = phone.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === root + '/companion' && r.request().postDataJSON().action === 'say',
    { timeout: 65000 }
  )
  const speech = phone.waitForResponse((r) => r.url().endsWith('/voice/speak'), { timeout: 65000 })
  // She hears by herself when a sentence is over.
  await micButton.click()
  const stt = await transcript
  assert.equal(stt.status(), 200)
  const words = (await stt.json()).text
  // Check the known microphone recording only. The transcript never selects a tool.
  assert.ok(spokenIssue ? /이슈|티켓/.test(words) : /(일정|회의|확인)/.test(words), 'STT mismatch')
  await shot(phone, 'transcribed')
  const response = await turn
  assert.equal(response.status(), 200)
  const { id } = response.request().postDataJSON()
  let reply
  for (let i = 0; i < 120 && !reply; i++) {
    const saved = await phone.request.get(root + '/conversation')
    reply = (await saved.json()).find((entry) => entry.id === id)
    if (!reply) await delay(250)
  }
  assert.ok(reply?.text === syntheticVoice, 'Expected the synthetic voice reply from Core')
  assert.equal((await speech).status(), 200)
  await phone.locator('.subtitle').waitFor({ timeout: 20000 })
  await shot(phone, 'speech')
  await phone.locator('.subtitle').waitFor({ state: 'hidden', timeout: 60000 })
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
  console.log('Test recording → GPU STT → synthetic reply → GPU voice with Live2D', measurements)
  assert.ok(measurements.peak > 0.015)
  if (spokenIssue) {
    await phone.locator('.sheet').getByText('DR-1').first().waitFor({ timeout: 30000 })
    assert.equal(await phone.locator('.subtitle').count(), 0)
    await shot(phone, 'spoken-issue')
    console.log('Synthetic spoken reply → fixture issue in compact work screen')
    await button(phone, '아이보').click()
    await phone.locator('[data-stage=ready]').first().waitFor()
  }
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
  await phone.getByRole('button', { name: /^확인할 것 \d/ }).click()
  await button(phone, '허용').waitFor()
  await shot(phone, 'approval')
  await button(phone, '허용').click()
  // The sixth digit sends it.
  const posted = phone.waitForResponse((r) => r.url().includes('/api/auth/2fa/'))
  await phone.getByLabel('인증번호', { exact: true }).fill(randomInt(100000, 1000000).toString())
  assert.equal((await posted).status(), 200)
  assert.equal((await api(path)).state, 'injected')
  assert.equal((await api(root + '/anchors')).find((a) => a.id === anchor.id)?.status, 'active')
  for (let i = 0; i < 12 && confirmed() === 0; i++) await delay(150)
  assert.equal(confirmed(), 1, 'one six-digit DOM event followed by an empty field')
  console.log('Mobile approval → isolated server DOM injection → confirmed input cleared')
  if (target) {
    host = await orcaHost(target)
    const secret = docker('exec', cid, 'cat', '/data/.secrets/relay')
    socket = pair(address, secret, p, host)
    await once(socket, 'open')
    const sessions = root + '/terminal/sessions'
    const { id } = await api(sessions, {})
    await api(sessions + '/' + id + '/input', { text: 'pwd', enter: true })
    let text = ''
    for (let i = 0; i < 40 && !/\/[a-zA-Z0-9._-]+\//.test(text); i++) {
      await delay(400)
      text = (await api(sessions + '/' + id)).text
    }
    assert.match(text, /\/[a-zA-Z0-9._-]+\//)
    console.log('Real Orca terminal executed a command through Core')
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
