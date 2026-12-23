// node --import tsx tests/stage/spoken-turn.mjs --exercise-transport
// Only --generate opts into the installed local AGY. Both modes need WSL and ko-KR.
// From a one-issue board, interrupt a spoken update before asking about the
// same issue. Require the actual subtitle, running audio, Core receipt and follow-up.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { test } from 'node:test'
import Fastify from 'fastify'
import { sql } from '../../apps/core/db/connect.ts'
import { installAssistant } from '../../apps/core/src/assistant/index.ts'
import { installDesktop } from '../../apps/core/src/desktop/index.ts'
import { defaultModel } from '../../apps/core/src/agents/choice.ts'
import { spokenAnswer } from '../../packages/client/src/answer-voice.ts'
import { desktop } from '../acceptance/desktop/fixture.mjs'
import { installSpeaker } from './system-speaker.mjs'

const [mode] = process.argv.slice(2)
if (process.argv.length !== 3 || !['--exercise-transport', '--generate'].includes(mode))
  throw Error('Choose --exercise-transport or --generate explicitly')
const generate = mode === '--generate'
const dueDate = '2027-03-18'

// Script only the HTTP planner. Keep its first turn open during playback.
// Decisions are fixed by sequence and never depend on the user's words.
function rehearsal(server, stopped) {
  const call = (name, args) => ({
    id: randomUUID(),
    type: 'function',
    function: { name, arguments: JSON.stringify(args) }
  })
  const steps = [
    {
      tool_calls: [
        call('speak', {
          text: '야간 개장을 준비하면서 조명 점검을 언제 할지 정할 수 있게 우선순위를 확인하고 이슈를 화면에 띄울게요.'
        }),
        call('inspect', { target: 'DOC-1', fields: ['priority'], open: true })
      ]
    },
    { content: '우선순위가 높아요.' },
    { tool_calls: [call('inspect', { target: 'recent', fields: ['dueDate'] })] },
    { content: dueDate }
  ]
  let feedback
  server.post('/plan', async ({ body }, reply) => {
    if (body.model !== 'spoken-test' || !steps.length) return reply.code(400).send()
    if (steps.length === 3) await stopped.promise
    if (steps.length === 2) feedback = JSON.parse(body.messages.at(-1).content).playback?.[0]
    return { choices: [{ message: steps.shift() }] }
  })
  return (playedMs, heardCharacters) => {
    assert.ok(!steps.length && feedback?.state === 'interrupted' && feedback.playedMs === playedMs)
    assert.ok(heardCharacters > 0 && Array.from(feedback.heardPrefixEstimate).length === heardCharacters)
  }
}

async function setup(t, stopped) {
  // Keep the desktop fixture's private SQLite file and disposable browser state in RAM.
  process.env.TMPDIR = '/dev/shm'
  delete process.env.AIBO_DESKTOP_TOKEN
  delete process.env.AIBO_MODEL_FILE_CONTEXT
  const server = Fastify({ logger: false, forceCloseConnections: true })
  const voiceId = randomUUID()
  await installSpeaker(server, voiceId)
  const verify = generate ? undefined : rehearsal(server, stopped)
  const origin = await server.listen({ host: '127.0.0.1', port: 0 })
  if (generate) process.env.AIBO_DESKTOP_TOKEN = randomBytes(32).toString('hex')
  else {
    process.env.VOICE_URL = origin
    process.env.AIBO_MODEL_URL = origin + '/plan'
    process.env.AIBO_MODEL = 'spoken-test'
  }
  let db
  let muted = false
  const launches = channel('child_process')
  const watch = ({ process: child }) =>
    child.once('spawn', () => {
      const flags = child.spawnargs
      if (flags.includes('--headless') && flags.includes('--mute-audio')) muted = true
    })
  launches.subscribe(watch)
  const env = await desktop(t, undefined, {
    companion: async (ctx) => {
      db = ctx.db
      if (generate) await installDesktop(ctx)
      await installAssistant(ctx)
    }
  }).finally(() => {
    launches.unsubscribe(watch)
    t.after(() => server.close())
  })
  const { page, api, ws } = env
  assert.ok(muted, 'Refusing unmuted playback')

  // Seed only the required character metadata. No mount, model or runtime.
  const motion = { expression: 'idle', motion: 'idle' }
  const manifest = {
    handle: 'speaker',
    displayName: '아이보',
    personaPrompt: '',
    live2d: {
      modelJsonPath: '/data/characters/speaker/model.json',
      idleMotion: 'idle',
      lipSyncParam: 'mouth'
    },
    voice: { provider: 'local-tts', voiceId, speed: 1, pitch: 0 },
    emotionMap: { neutral: motion, thinking: motion, alert: motion, happy: motion }
  }
  await db.rows(sql`INSERT INTO characters
    (id,workspace_id,name,handle,model_mount_path,tts_voice_id,tts_config_json,persona_prompt,emotion_map_json,manifest_json,is_active)
    VALUES (${randomUUID()},${ws.split('/').at(-1)},${manifest.displayName},${manifest.handle},
      ${manifest.live2d.modelJsonPath},${voiceId},${JSON.stringify(manifest.voice)},'',
      ${JSON.stringify(manifest.emotionMap)},${JSON.stringify(manifest)},1)`)
  if (generate) {
    const config = await api(ws + '/desktop')
    assert.ok(config.machines.some((m) => m.id === 'local' && m.agents.includes('agy')))
    const brain = { agent: 'agy', model: defaultModel, host: 'local' }
    const voicePort = Number(new URL(origin).port)
    await api(
      ws + '/desktop',
      {
        settings: { ...config.settings, brain, voicePort, session: { agent: 'shell' } },
        character: config.character
      },
      'PUT'
    )
  }
  await page.reload()
  await page.locator('.d-network.online').waitFor()
  await env.button('자동 음성').waitFor()
  return { ...env, verify }
}

// Observe the existing WebAudio graph with a parallel, unconnected analyser.
// Do not replace fetch, reschedule playback, or consume the application's stream.
function observe() {
  const now = () => Math.round(performance.now())
  const marks = (window.marks = { start: now() })
  const start = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (when, ...rest) {
    start.call(this, when, ...rest)
    AudioBufferSourceNode.prototype.start = start
    const meter = this.context.createAnalyser()
    this.connect(meter)
    const samples = new Float32Array(meter.fftSize)
    const sample = () => {
      if (marks.ended) return
      meter.getFloatTimeDomainData(samples)
      if (samples.some((v) => Math.abs(v) > 0.008)) marks.signal ??= now()
      marks.played = Math.round((this.context.currentTime - when) * 1000)
      requestAnimationFrame(sample)
    }
    this.addEventListener('ended', () => {
      marks.ended = now()
    })
    requestAnimationFrame(sample)
  }
  const observer = new IntersectionObserver(
    ([entry]) => {
      marks.visible = entry.intersectionRatio > 0.95 && entry.target.checkVisibility()
      if (marks.visible) marks.subtitle ??= now()
    },
    { threshold: 0.95 }
  )
  const changes = new MutationObserver(() => {
    const line = document.querySelector('.d-assistant .d-subtitle')
    if (line?.textContent.trim()) {
      changes.disconnect()
      observer.observe(line)
    }
  })
  changes.observe(document.body, { subtree: true, childList: true })
}

async function scene(t, compact) {
  const stopped = Promise.withResolvers()
  t.after(stopped.resolve)
  const { page, api, root, ws, field, button, response, verify } = await setup(t, stopped)
  if (compact) await page.setViewportSize({ width: 600, height: 400 })
  const issue = await api(root + '/issues', {
    title: '야간 온실 조명 점검',
    priority: 'high',
    dueDate
  })
  const input = field('아이보에게 질문')
  const caption = page.locator('.d-assistant .d-subtitle')
  const stage = page.locator('.d-stage')
  const bounds = await stage.boundingBox()
  assert.equal(await caption.count(), 0)
  const ask = () => response(root + '/instructions', () => input.press('Enter'))
  await input.fill(
    `온실 야간 개장 전에 ${issue.issueKey} 건을 살펴보자. 먼저 뭘 확인할지 한 문장으로 소리 내서 말해 주고, 이어서 그 이슈를 열어 우선순위를 확인해 줘.`
  )
  await page.evaluate(observe)
  page.setDefaultTimeout(generate ? 245000 : 30000)
  const [turn, voice] = await Promise.all([ask(), page.waitForResponse('**' + ws + '/voice/speak')])
  assert.equal(voice.status(), 200)
  await page.waitForFunction(() => window.marks.signal && window.marks.played >= 1250, null, {
    timeout: 10000
  })
  const stop = button('재생 정지')
  async function checkCaption() {
    assert.ok(await page.evaluate(() => window.marks.visible), 'Subtitle clipped during speech')
    assert.ok((await caption.textContent()) === voice.request().postDataJSON().text)
    assert.deepEqual(await stage.boundingBox(), bounds)
    for (const node of [caption, stop, input]) {
      assert.ok(
        await node.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return (
            r.width > 0 &&
            r.height > 0 &&
            r.bottom <= innerHeight &&
            r.right <= innerWidth &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          )
        }),
        'Playback controls must remain inside the viewport and unobstructed'
      )
    }
    return caption.evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect()
      return { top, bottom, overflow: el.scrollHeight - el.clientHeight }
    })
  }
  const geometry = await checkCaption()
  if (compact) {
    assert.equal(geometry.overflow, 0)
    await button('포트레이트 전환').click()
    await page.locator('.d-assistant .d-portrait').waitFor({ state: 'detached' })
    assert.deepEqual(await checkCaption(), geometry)
  } else if (!generate && geometry.overflow) {
    // The tall desktop has a narrower panel. Follow the next spoken line
    // inside the two-line window without scrolling the rest of the assistant.
    await page.waitForFunction(() => document.querySelector('.d-subtitle')?.scrollTop > 0, null, {
      timeout: 7000
    })
    assert.deepEqual(await checkCaption(), geometry)
  }
  await stop.evaluate((el) =>
    el.addEventListener(
      'click',
      () => {
        window.marks.stop = Math.round(performance.now())
      },
      { once: true }
    )
  )
  const [ack] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.startsWith(root + '/playback/') &&
        r.request().postDataJSON().playedMs > 0,
      { timeout: 5000 }
    ),
    compact ? stop.press('Space') : stop.click({ timeout: 5000 })
  ])
  assert.equal(ack.status(), 204)
  stopped.resolve()
  const { state, playedMs, durationMs, heardCharacters } = ack.request().postDataJSON()
  assert.ok(state === 'interrupted' && playedMs > 0 && playedMs < durationMs)
  await page.waitForFunction(() => window.marks.ended, null, { timeout: 3000 })
  await caption.waitFor({ state: 'detached', timeout: 3000 })
  assert.ok(await input.evaluate((el) => el === document.activeElement))
  const frames = (await turn.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const speech = frames.find((e) => e.type === 'speak')
  assert.ok(speech && ack.url().endsWith('/' + speech.speechId))
  assert.ok(
    frames
      .slice(frames.indexOf(speech) + 1)
      .some((e) => e.type === 'show' && e.link.kind === 'issue' && e.link.id === issue.id)
  )
  assert.ok(voice.request().postDataJSON().text === spokenAnswer(speech.text).text)
  const lines = page.locator('.d-assistant .d-message:not(.d-mine) .d-spoken')
  assert.ok((await lines.first().textContent()) === speech.text)
  const first = await turn.json()
  await page.locator(`.pl-detail[data-aibo-issue="${issue.id}"]`).waitFor({ timeout: 5000 })
  const times = await page.evaluate(
    ([turn, ack]) => {
      const { start, subtitle, signal, stop, ended, played } = window.marks
      const { responseStart, responseEnd } = performance.getEntriesByName(turn).at(-1)
      return {
        streamMs: Math.round(responseStart) - start,
        subtitleMs: subtitle - start,
        signalMs: signal - start,
        stopMs: stop - start,
        endedMs: ended - start,
        ackMs: Math.round(performance.getEntriesByName(ack).at(-1).responseEnd) - start,
        observedPlayedMs: played,
        resultMs: Math.round(responseEnd) - start
      }
    },
    [turn.url(), ack.url()]
  )
  assert.ok(times.streamMs <= times.subtitleMs && times.subtitleMs <= times.signalMs)
  assert.ok(
    times.signalMs < times.stopMs && times.stopMs <= times.endedMs && times.stopMs <= times.ackMs
  )
  assert.ok(Math.abs(times.observedPlayedMs - playedMs) < 200)
  assert.ok(times.subtitleMs < times.resultMs, 'Expected a visible update before the turn finished')
  assert.ok(heardCharacters === undefined || heardCharacters < Array.from(speech.text).length)
  await input.fill('그 건의 마감일도 확인해서 YYYY-MM-DD 형식으로 알려 줘.')
  const [reply, end] = await Promise.all([
    ask(),
    compact &&
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname.startsWith(root + '/playback/') &&
          r.request().postDataJSON().state === 'ended'
      )
  ])
  const second = await reply.json()
  assert.ok(second.id !== first.id && second.links?.some((l) => l.kind === 'issue' && l.id === issue.id))
  assert.ok(second.text.includes(dueDate))
  await lines.filter({ hasText: dueDate }).last().waitFor({ timeout: 5000 })
  assert.ok((await lines.last().textContent()) === second.text)
  if (end) {
    assert.equal(end.status(), 204)
    await caption.waitFor({ state: 'detached', timeout: 3000 })
    assert.deepEqual(await stage.boundingBox(), bounds)
  }
  verify?.(playedMs, heardCharacters)
  console.log({ ...times, playedMs, durationMs, ack: ack.status(), geometry })
}

test('Korean speech and interruption ' + mode, { timeout: 540000 }, (t) => scene(t, false))
if (!generate) test('600 × 400 · Korean subtitle and stop', (t) => scene(t, true))
