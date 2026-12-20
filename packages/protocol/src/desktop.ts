import { z } from 'zod'
import { AgentChoice, Label } from './domain.ts'

// Display preferences only. Paths and executable arguments are resolved
// exclusively by the application on the selected execution host.
export const BrainChoice = z.strictObject({
  agent: z.enum(['agy', 'codex', 'off']),
  host: Label,
  model: AgentChoice.shape.model
})
export type BrainChoice = z.infer<typeof BrainChoice>
export const DesktopSettings = z.strictObject({
  brain: BrainChoice,
  session: AgentChoice,
  preferredHost: Label,
  portraitHeight: z.int().min(140).max(690).default(340),
  portraitCrop: z.enum(['bust', 'full']).default('bust'),
  portraitVisible: z.boolean().default(true),
  voicePort: z.int().min(1024).max(65535).nullable().default(null)
})
export type DesktopSettings = z.infer<typeof DesktopSettings>
export type ExecutionMachine = { id: string; name: string; agents: AgentChoice['agent'][]; git: boolean }
export type DesktopStatus = {
  settings: DesktopSettings
  machines: ExecutionMachine[]
  character: string
  runtime: boolean
  configured: boolean
}
export type FolderSelection = { path: string; signature: string }
