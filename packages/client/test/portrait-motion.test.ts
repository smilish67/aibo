import assert from 'node:assert/strict'
import test from 'node:test'
import type { CharacterManifest, VoiceFrame } from '@aibo/protocol'
import { AnimationClock } from '../src/animation-clock.ts'
import { createPortraitMotion, type PortraitInput, type Rig } from '../src/portrait-motion.ts'

const rest = { expression: 'neutral', motion: 'Idle' }
const pack: CharacterManifest = {
  handle: 'test',
  displayName: 'Test',
  live2d: { modelJsonPath: '/data/characters/test/model.json', lipSyncParam: 'Jaw', idleMotion: 'Idle' },
  personaPrompt: '',
  voice: { provider: 'test', voiceId: 'test', pitch: 0, speed: 1 },
  emotionMap: {
    neutral: rest,
    alert: rest,
    thinking: rest,
    happy: { expression: 'Smile', motion: 'Wave' }
  }
}
const frame: VoiceFrame = {
  sessionId: 'voice',
  type: 'voice:frame',
  tsMs: 0,
  rms: 0.3,
  viseme: '',
  seq: 1,
  captionDelta: '',
  emotion: 'happy'
}
const standard = [
  'Jaw',
  'Smile',
  'ParamAngleX',
  'ParamAngleY',
  'ParamAngleZ',
  'ParamEyeBallX',
  'ParamEyeBallY',
  'ParamBodyAngleX',
  'ParamBodyAngleY',
  'ParamBodyAngleZ',
  'ParamEyeLOpen',
  'ParamEyeROpen',
  'ParamBreath',
  'ParamBrowLY',
  'ParamMouthForm'
]

function rig(ids = standard, controls: Partial<Rig> = {}) {
  const values: Record<string, number> = {}
  const motion = createPortraitMotion({
    internalModel: {
      coreModel: {
        _model: { parameters: { ids } },
        setParameterValueByIndex(index, value) {
          assert.ok(ids[index] && Number.isFinite(value))
          values[ids[index]!] = value
        }
      }
    },
    ...controls
  })
  function run(frames: number, props: PortraitInput = {}, reduced = false, manifest = pack) {
    for (let i = 0; i < frames; i++) motion.apply(1000 / 60, props, manifest, reduced)
    return { ...values }
  }
  return { run, motion, values }
}

test('guidance leads with eyes, follows through with the body, and tracks moving work without snapping', () => {
  const { run, motion } = rig()
  motion.point({ x: 1, y: 1 })
  const guide = { activity: 'guiding', lookAt: { x: -2, y: -1 } } as const
  const first = run(3, guide)
  assert.ok(first.ParamEyeBallX < -0.6 && first.ParamEyeBallY > 0.55)
  assert.ok(first.ParamAngleX < -7 && first.ParamAngleX > -10 && first.ParamBodyAngleX > -2.5)
  const held = run(48, guide)
  assert.ok(held.ParamAngleX < -22 && held.ParamBodyAngleX < -8 && held.ParamAngleY > 14)
  const opposite = { ...guide, lookAt: { x: 1, y: 1 } }
  const reversing = run(3, opposite)
  assert.ok(reversing.ParamEyeBallX > 0 && reversing.ParamAngleX < 0 && reversing.ParamBodyAngleX < -4)
  const right = run(50, opposite)
  assert.ok(right.ParamEyeBallY < -0.8 && right.ParamAngleY < -12 && right.ParamBodyAngleX > 9)
  const released = run(75)
  assert.ok(Math.abs(released.ParamAngleX) < 7 && Math.abs(released.ParamEyeBallY) < 0.1)
})

test('listening inclines, waiting shifts, and a short report nods just once', () => {
  const { run } = rig()
  const listening = run(36, { activity: 'listening' })
  assert.ok(
    listening.ParamAngleZ > 14 && listening.ParamBodyAngleY < -4 && listening.ParamBodyAngleZ > 6
  )
  const waiting = run(40, { activity: 'thinking' })
  assert.ok(waiting.ParamAngleZ < -10 && waiting.ParamEyeBallY < -0.4 && waiting.ParamBodyAngleZ < -3)
  const later = run(125, { activity: 'thinking' })
  assert.ok(Math.abs(waiting.ParamAngleX - later.ParamAngleX) > 5)
  run(50)
  run(1, { activity: 'reporting' })
  assert.ok(run(25).ParamAngleY < -13)
  assert.ok(Math.abs(run(50).ParamAngleY) < 4)
  const peak = run(26, { activity: 'reporting' })
  assert.ok(peak.ParamAngleY < -10 && peak.Jaw === 0)
  assert.ok(Math.abs(run(90, { activity: 'reporting' }).ParamAngleY) < 4)
  const speaking = run(34, { activity: 'speaking' })
  assert.ok(speaking.ParamBodyAngleX > 1 && speaking.Jaw === 0)
})

test('voice preempts waiting, drives the custom jaw through pauses, and releases back to work', () => {
  const clips: string[] = []
  const { run, motion } = rig(standard, {
    motion: async (name) => {
      clips.push(name)
      return false
    }
  })
  const input = { activity: 'thinking', emotion: 'alert' } as const
  run(70, input)
  const first = run(1, { ...input, frame })
  assert.ok(first.Jaw > 0 && first.Jaw < 0.4)
  const speaking = run(20, { ...input, frame })
  assert.ok(speaking.Smile > 0.7 && speaking.Jaw > 0.74 && speaking.ParamEyeBallY > -0.1)
  assert.equal(motion.emotion, 'happy')
  assert.ok(run(20, { ...input, frame: { ...frame, seq: 2, rms: 0 } }).Jaw < 0.001)
  assert.deepEqual(clips, ['Idle', 'Wave'])
  const resumed = run(35, input)
  assert.ok(resumed.Smile === 0 && resumed.ParamEyeBallY < -0.4 && resumed.Jaw < 0.001)
  assert.equal(motion.emotion, 'alert')
  const preview = run(40, {
    studioPreview: true,
    frame: { ...frame, seq: 0, rms: 0, emotion: 'thinking' }
  })
  assert.ok(preview.ParamAngleZ < -6)
})

test('authored turns retain influence during idle and yield to guidance and speech', () => {
  let turn = 0,
    jaw = 0
  const { run } = rig(standard, {
    internalModel: {
      motionManager: { isFinished: () => false },
      coreModel: {
        _model: { parameters: { ids: ['ParamBodyAngleX', 'Jaw'] } },
        setParameterValueByIndex(index, value, weight = 1) {
          const blended = 10 * (1 - weight) + value * weight
          if (index === 0) turn = blended
          else jaw = blended
        }
      }
    }
  })
  run(60)
  assert.ok(turn > 6 && jaw === 0)
  run(60, { activity: 'guiding', lookAt: { x: -1, y: 0 } })
  assert.ok(turn < -5)
  run(30, { frame })
  assert.ok(jaw > 0.74 && jaw < 0.76)
  run(1, {}, true)
  assert.equal(turn, 0)
})

test('reduced motion freezes ornament, stops clips and keeps frame expression and lips', () => {
  let stops = 0,
    plays = 0
  const { run, values } = rig(standard, {
    motion: async () => {
      plays++
      return true
    },
    internalModel: {
      motionManager: { stopAllMotions: () => stops++ },
      coreModel: {
        _model: { parameters: { ids: standard } },
        setParameterValueByIndex(i, n) {
          values[standard[i]!] = n
        }
      }
    }
  })
  run(30, { activity: 'guiding' })
  const reduced = run(196, { frame, lookAt: { x: -1, y: -1 } }, true)
  assert.equal(reduced.ParamEyeLOpen, 1)
  assert.equal(reduced.ParamEyeROpen, 1)
  assert.equal(reduced.ParamBreath, 0.5)
  assert.equal(reduced.ParamEyeBallX, 0)
  assert.equal(reduced.ParamBodyAngleX, 0)
  assert.equal(reduced.ParamAngleY, 0)
  assert.ok(reduced.Jaw > 0.74 && reduced.Smile > 0.7)
  assert.deepEqual(run(60, { frame }, true), reduced)
  assert.equal(plays, 1)
  assert.equal(stops, 1)
  assert.ok(run(60, { activity: 'guiding' }).ParamAngleX < -17)
  assert.equal(plays, 2)
})

test('sparse rigs handle absent clips, invalid targets, bounded axes and changed bindings', () => {
  const { run } = rig(['Jaw', 'Smile', 'ParamAngleX'], {
    motion: () => {
      throw Error('missing')
    }
  })
  const result = run(40, { frame, lookAt: { x: NaN, y: Infinity } })
  assert.deepEqual(Object.keys(result).sort(), ['Jaw', 'ParamAngleX', 'Smile'])
  assert.ok(result.Smile > 0.7)
  const update = { ...pack, emotionMap: { ...pack.emotionMap, happy: rest } }
  assert.equal(run(2, { frame }, false, update).Smile, 0)
  let turn = 0
  const motion = createPortraitMotion({
    internalModel: {
      coreModel: {
        _model: { parameters: { ids: ['ParamBodyAngleX'], minimumValues: [-2], maximumValues: [3] } },
        setParameterValueByIndex(index, value) {
          assert.equal(index, 0)
          turn = value
        }
      }
    }
  })
  for (const x of [-1, 1]) {
    for (let i = 0; i < 60; i++)
      motion.apply(1000 / 60, { activity: 'guiding', lookAt: { x, y: 0 } }, pack, false)
    assert.equal(turn, x < 0 ? -2 : 3)
  }
})

test('sustained rendering uses elapsed time at varying refresh rates and resets cleanly', () => {
  for (const hz of [60, 90, 144]) {
    const clock = new AnimationClock()
    const { values, motion } = rig()
    let count = 0,
      low = 1,
      high = -1
    for (let i = 0; i < 120 * hz; i++) {
      const dt = clock.tick((i * 1000) / hz)
      if (!dt) continue
      motion.apply(dt, {}, pack, false)
      low = Math.min(low, values.ParamEyeLOpen)
      high = Math.max(high, values.ParamEyeLOpen)
      count++
    }
    assert.equal(count, 7200)
    assert.ok(low < 0.02 && high === 1)
    assert.equal(clock.tick(0), 1000 / 60)
    assert.equal(clock.tick(5000), 90)
    assert.equal(clock.tick(5001), 0)
    clock.reset()
    assert.equal(clock.tick(10000), 1000 / 60)
  }
})
