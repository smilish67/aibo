/** Only these profiles can start a program. The renderer cannot supply arguments or paths. */
export const ACP_PROFILES = {
  agy: { title: 'Antigravity', command: 'agy acp' },
  gemini: { title: 'Gemini CLI', command: 'gemini --acp --approval-mode default' },
  opencode: { title: 'OpenCode', command: 'opencode acp' },
  'claude-agent-acp': { title: 'Claude Code · ACP 어댑터', command: 'claude-agent-acp' },
  'codex-acp': { title: 'Codex · ACP 어댑터', command: 'codex-acp' }
} as const

export type AcpProfile = keyof typeof ACP_PROFILES
export type ProviderKind = 'acp' | 'ollama' | 'openai' | 'ondevice'
export type ManualKind = Exclude<ProviderKind, 'ondevice'>
export const DEVICE_MODEL = 'Qwen3-1.7B-Q4_K_M'
export const DEVICE_ZIP = 'llama-b13171-bin-win-cpu-x64.zip'
export const DEVICE_NAME = 'Qwen3 · 이 PC'
export interface DeviceProgress {
  cache?: boolean
  phase: 'engine' | 'model' | 'verify'
  received: number
  total: number
}
export interface DeviceStatus {
  supported: boolean
  progress?: DeviceProgress
  lowMemory?: boolean
  remainingFiles?: boolean
}
export interface ProviderInfo {
  id: string
  name: string
  kind: ProviderKind
  model: string
  endpoint?: string
  cli?: AcpProfile
  executable?: string
  hasKey: boolean
  needsKey?: boolean
  sessionKey?: boolean
}

export interface CliChoice {
  ticket: string
  executable: string
}

export interface ModelMessage {
  role: 'assistant' | 'system' | 'user'
  content: string
}

export interface Generation {
  providerId: string
  sessionId: string
  messages: ModelMessage[]
}

/** A cli ticket comes only from a user-initiated search or native file dialog. */
export interface ProviderDraft {
  id?: string
  kind: ManualKind
  name: string
  model?: string
  endpoint?: string
  cli?: AcpProfile
  ticket?: string
  apiKey?: string
  sessionKey?: boolean
  clearKey?: boolean
  approved?: boolean
}

export const DEFAULT_OLLAMA = 'http://127.0.0.1:11434'
export const DEFAULT_OPENAI = 'https://api.openai.com/v1'
