import { z } from 'zod'

const maxBytes = 8192
const header = { format: 'aibo-motion', version: 1 } as const
const angle = z.number().int().min(-15).max(15)

const stepSchema = z.strictObject({
  ms: z.number().int().min(250).max(1500),
  nod: angle,
  tilt: angle,
  turn: angle,
  smile: z.number().int().min(0).max(100)
})

export const motionSchema = z.strictObject({
  name: z
    .string()
    .regex(/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]{1,40}$/u)
    .refine((name) => name === name.trim()),
  steps: z.array(stepSchema).min(1).max(6)
})

export type MotionStep = z.infer<typeof stepSchema>
export type Motion = z.infer<typeof motionSchema>

export function sameMotion(a?: Motion, b?: Motion): boolean {
  if (!a || !b) {
    return a === b
  }
  return (
    a.name === b.name &&
    a.steps.length === b.steps.length &&
    a.steps.every(({ ms, nod, tilt, turn, smile }, index) => {
      const step = b.steps[index]
      return (
        step.ms === ms &&
        step.nod === nod &&
        step.tilt === tilt &&
        step.turn === turn &&
        step.smile === smile
      )
    })
  )
}

const fileSchema = z.strictObject({
  format: z.literal(header.format),
  version: z.literal(header.version),
  ...motionSchema.shape
})

export function parseMotion(bytes: Uint8Array): Motion | undefined {
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
    return undefined
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const { name, steps } = fileSchema.parse(JSON.parse(text))
    return { name, steps }
  } catch {
    return undefined
  }
}

export function encodeMotion(motion: Motion): Uint8Array {
  const data = motionSchema.parse(motion)
  const bytes = new TextEncoder().encode(JSON.stringify({ ...header, ...data }))
  if (bytes.byteLength > maxBytes) {
    throw new RangeError('Motion file is too large')
  }
  return bytes
}

type Pose = Omit<MotionStep, 'ms'>
const neutral: Pose = { nod: 0, tilt: 0, turn: 0, smile: 0 }
const returnMs = 400

function interpolate(from: Pose, to: Pose, progress: number): Pose {
  const t = progress * progress * (3 - 2 * progress)
  const mix = (a: number, b: number) => a + (b - a) * t
  return {
    nod: mix(from.nod, to.nod),
    tilt: mix(from.tilt, to.tilt),
    turn: mix(from.turn, to.turn),
    smile: mix(from.smile, to.smile)
  }
}

export function sampleMotion(motion: Motion, elapsedMs: number): Pose | undefined {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || motion.steps.length === 0) {
    return undefined
  }
  let from = neutral
  let remaining = elapsedMs
  for (const step of motion.steps) {
    if (remaining <= step.ms) {
      return interpolate(from, step, remaining / step.ms)
    }
    remaining -= step.ms
    from = step
  }
  return remaining <= returnMs ? interpolate(from, neutral, remaining / returnMs) : undefined
}
