import { z } from 'zod'
import type { SetupEnvironment } from '../../../../../shared/aibo/setup-environment'
import { instructionsLimit, nameLimit } from '../colleagues/model'

const suggestion = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(nameLimit)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  instructions: z.string().trim().min(1).max(instructionsLimit),
  plan: z.string().trim().min(1).max(2400)
})

export type Suggestion = z.infer<typeof suggestion>

export function parseSuggestion(raw: string): Suggestion | undefined {
  if (raw.length > 16384) {
    return
  }
  const text = raw.trim()
  const source = /^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]+)\r?\n\x60{3}$/i.exec(text)?.[1] ?? text
  try {
    const parsed = suggestion.safeParse(JSON.parse(source))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

// Exclude distribution names, device paths and model file names from setup requests.
export function deviceSummary(data: SetupEnvironment): string {
  return JSON.stringify({
    os: data.platform,
    arch: data.arch,
    ramGiB: Math.round(data.memoryBytes / 2 ** 30),
    gpu: data.gpus.slice(0, 3),
    wslCount: data.wslDistros?.length ?? null,
    amadeusManifest: data.amadeusManifest
  })
}
