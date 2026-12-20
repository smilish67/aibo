import type { CharacterManifest, VoiceFrame } from '@aibo/protocol'

// Behaviour references only, from the supplied drum/static/performer-motion.js
// (SHA-256 a8c47c0b3c8e…) and performer.js (853f83cf5888…). Eyes lead the
// head and torso. No rig-specific morphs, mesh edits or authored motion data.
export type Activity = 'idle' | 'listening' | 'thinking' | 'reporting' | 'guiding' | 'speaking'
type Point = { x: number; y: number }
export type PortraitInput = {
  activity?: Activity
  /** Normalized screen coordinates. Left/top is (-1, -1). */
  lookAt?: Point
  frame?: VoiceFrame | null
  emotion?: VoiceFrame['emotion']
  studioPreview?: boolean
}

export type Rig = {
  internalModel: {
    coreModel: {
      setParameterValueByIndex: (index: number, value: number, weight?: number) => void
      _model?: {
        parameters: {
          ids: string[]
          minimumValues?: ArrayLike<number>
          maximumValues?: ArrayLike<number>
        }
      }
    }
    motionManager?: { stopAllMotions?: () => void; isFinished?: () => boolean }
  }
  motion?: (group: string) => Promise<boolean>
  expression?: (name: string) => Promise<boolean>
}

const limit = (n: number, max = 1) => Math.max(-max, Math.min(max, n))
const axis = (n: number) => (Number.isFinite(n) ? limit(n) : 0)
const ease = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds)
const pulse = (age: number, duration: number) =>
  age >= 0 && age < duration ? Math.sin((Math.PI * age) / duration) ** 2 : 0

// Imported packs can have a default mapping even when the named group
// doesn't exist. A missing clip must never interrupt procedural updates.
async function play(model: Rig, kind: 'motion' | 'expression', name: string) {
  try {
    await model[kind]?.(name)
  } catch {
    // The rig can still use its standard parameters.
  }
}

export function createPortraitMotion(model: Rig) {
  const core = model.internalModel.coreModel
  const params = core._model?.parameters
  const ids = new Map(params?.ids.map((id, i) => [id, i]))
  function put(id: string, value: number, weight = 1) {
    const i = ids.get(id)
    if (i === undefined) return
    const min = params?.minimumValues?.[i] ?? -Infinity
    const max = params?.maximumValues?.[i] ?? Infinity
    core.setParameterValueByIndex(i, Math.min(max, Math.max(min, value)), weight)
  }

  let clock = 0,
    entered = 0,
    report = -Infinity,
    stress = -Infinity,
    gesture = -Infinity
  let activity: Activity = 'idle',
    emotion = '',
    expression = '',
    motion = ''
  let map: CharacterManifest['emotionMap'] | undefined
  let masks: string[] = []
  let pointer: Point | undefined,
    pointerUntil = 0
  let reduced = false,
    voiced = false
  let weight = 1
  let gazeX = 0,
    gazeY = 0,
    yaw = 0,
    pitch = 0,
    roll = 0
  let turn = 0,
    bend = 0,
    lean = 0,
    brow = 0,
    mouth = 0

  function bind(next: CharacterManifest['emotionMap'], mood: VoiceFrame['emotion'], reduce: boolean) {
    if (map !== next) {
      for (const id of masks) put(id, 0)
      map = next
      masks = []
      for (const state of Object.values(map))
        if (state && ids.has(state.expression) && !masks.includes(state.expression))
          masks.push(state.expression)
    }
    const binding = map[mood] ?? map.neutral
    if (emotion !== mood || binding.expression !== expression) {
      expression = binding.expression
      if (!ids.has(expression) && expression !== 'neutral') void play(model, 'expression', expression)
    }
    if (reduce !== reduced || emotion !== mood || binding.motion !== motion) {
      if (reduce && !reduced) model.internalModel.motionManager?.stopAllMotions?.()
      motion = binding.motion
      if (!reduce) void play(model, 'motion', motion)
      gesture = clock
    }
    emotion = mood
    reduced = reduce
  }

  function move(dt: number, focus: Point | undefined, breath: number) {
    const listening = activity === 'listening',
      thinking = activity === 'thinking'
    const guiding = activity === 'guiding',
      speaking = activity === 'speaking'
    const drift = Math.sin(clock * 0.84) + 0.45 * Math.sin(clock * 1.53)
    const x = focus ? axis(focus.x) : guiding ? -0.85 : thinking ? 0.56 + drift * 0.17 : drift * 0.13
    const y = focus ? -axis(focus.y) : thinking ? -0.55 : listening ? 0.24 : breath * 0.08
    const entry = pulse(clock - entered, 1.1)
    const answer = pulse(clock - report, 0.72)
    const beat = pulse(clock - stress, 0.42)
    const age = clock - gesture
    const shake = motion === 'Shake' ? 18 * Math.sin(9 * age) * pulse(age, 1.2) : 0
    const nod = motion === 'Nod' || motion === 'Bow' ? 18 * pulse(age, 0.95) : 0
    const emphasis = speaking ? Math.max(beat, entry * 0.7) : 0
    const dip = Math.max(nod, answer * 21, emphasis * 8)
    const tilt = listening
      ? 11 + entry * 6
      : thinking
        ? -10 - entry * 5
        : guiding
          ? -x * 9
          : answer * 7 - emphasis * 6
    const eye = ease(dt, 0.045),
      head = ease(dt, 0.115),
      body = ease(dt, 0.215)
    gazeX += (x * 0.94 - gazeX) * eye
    gazeY += (y * 0.86 - gazeY) * eye
    yaw += (limit(x * (guiding ? 26 : 19) + drift * 2 + shake + emphasis * 5, 30) - yaw) * head
    pitch += (limit(y * 16 + breath * 1.8 - dip - (listening ? 6 * entry : 0), 30) - pitch) * head
    roll += (tilt + drift * 2.4 - roll) * head
    const twist = x * (guiding ? 10 : 7) + drift * 1.4 + answer * 7 + emphasis * 4
    turn += (limit(twist - (listening ? 3.5 : 0), 10) - turn) * body
    bend += (-1.2 - (listening ? 4 : thinking ? 2 : 0) - dip * 0.24 + breath * 0.7 - bend) * body
    lean += (tilt * 0.46 + drift * 1.7 - lean) * body
    brow += ((listening ? 0.35 : thinking ? -0.2 : beat * 0.33 + answer * 0.28) - brow) * head
  }

  function apply(ms: number, input: PortraitInput, manifest: CharacterManifest, reduce: boolean) {
    const dt = ms / 1000
    clock += dt
    const { frame } = input
    const mood = frame?.emotion ?? input.emotion ?? 'neutral'
    bind(manifest.emotionMap, mood, reduce)
    // Studio also sends a silent frame to preview expressions without audio.
    const speech = frame && (!input.studioPreview || frame.rms > 0 || frame.seq > 0)
    const next = speech ? 'speaking' : (input.activity ?? (mood === 'thinking' ? 'thinking' : 'idle'))
    if (next !== activity) {
      activity = next
      entered = clock
      // Let even a one-frame result finish its nod unless new work takes over.
      if (activity === 'reporting') report = clock
      else if (activity !== 'idle') report = -Infinity
      stress = -Infinity
    }
    const energy = frame && Number.isFinite(frame.rms) ? Math.max(0, Math.min(1, frame.rms * 2.5)) : 0
    if (energy > 0.2 && !voiced && clock - stress > 0.55) stress = clock
    voiced = energy > 0.2
    mouth += (energy - mouth) * ease(dt, 0.04)

    const focus = input.lookAt ?? (clock < pointerUntil ? pointer : undefined)
    const breath = reduce ? 0 : Math.sin(clock * 1.73)
    if (reduce) {
      gazeX = gazeY = yaw = pitch = roll = turn = bend = lean = brow = 0
      report = stress = -Infinity
    } else move(dt, focus, breath)
    // Retain the pack's authored movement where a clip is actually playing.
    // Gaze, expression and the configured speech parameter always take priority.
    const playing = !reduce && model.internalModel.motionManager?.isFinished?.() === false
    const resting = activity === 'idle' && !focus && clock - report > 1
    const target = playing ? (resting ? 0.35 : 0.85) : 1
    weight = reduce ? 1 : weight + (target - weight) * ease(dt, 0.12)
    const open = reduce ? 1 : 1 - pulse((clock % 4.6) - 3.65, 0.24)
    put('ParamAngleX', yaw, weight)
    put('ParamAngleY', pitch, weight)
    put('ParamAngleZ', roll, weight)
    put('ParamBodyAngleX', turn, weight)
    put('ParamBodyAngleY', bend, weight)
    put('ParamBodyAngleZ', lean, weight)
    put('ParamBreath', 0.5 + breath * 0.38)
    put('ParamEyeBallX', gazeX)
    put('ParamEyeBallY', gazeY)
    put('ParamEyeLOpen', open)
    put('ParamEyeROpen', open)
    put('ParamBrowLY', brow)
    put('ParamBrowRY', brow)
    put('ParamMouthForm', mood === 'happy' ? 0.88 : mood === 'apologetic' ? -0.3 : 0.06)
    for (const id of masks) put(id, id === expression ? 0.76 : 0)
    put(manifest.live2d.lipSyncParam, mouth)
  }

  return {
    apply,
    point(target?: Point) {
      pointer = target
      pointerUntil = clock + 1.8
    },
    get mouth() {
      return mouth
    },
    get emotion() {
      return emotion
    }
  }
}
