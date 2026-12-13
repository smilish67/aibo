import { isHtmlDocumentCodeBlock, splitHtmlDocumentFences } from '../markdown/html-document-fences'
import type { ColleagueFolderInput, ColleagueFolderResult } from './colleague-folder'
import type { BrainRequest, BrainResult } from './brain-actions'
import type { BrainAsk, BrainAnswer } from './brain-ask'
import type { SetupEnvironment } from './setup-environment'

export const companionTabs = [
  'chat',
  'together',
  'work',
  'agenda',
  'library',
  'memory',
  'settings'
] as const
export type CompanionTab = (typeof companionTabs)[number]
export type Placement = 'attached' | 'floating'
export type Viewport = { x: number; y: number; width: number; height: number }

export const activityNames = [
  'idle',
  'ready',
  'listening',
  'thinking',
  'speaking',
  'buffering',
  'transcribing'
] as const
export type CompanionActivity = (typeof activityNames)[number]
const sharedGestures = ['fold', 'relax', 'nod', 'tilt', 'shrug'] as const
const liveGestures = [
  'chin',
  'tuck',
  'tie',
  'sleeve',
  'heart',
  'giggle',
  'stretch',
  'wink',
  'lean',
  'scan',
  'doubleNod',
  'shake',
  'sigh',
  'bow'
] as const
const vrmGestures = ['wave', 'explain'] as const
export const companionGestures = [...sharedGestures, ...liveGestures, ...vrmGestures] as const
export type CompanionGesture = (typeof companionGestures)[number]

export type FaceState = {
  kind: 'pending' | 'live2d' | 'vrm' | 'unavailable'
  activity: CompanionActivity
  calling: boolean
  tab: CompanionTab | null
  hasReply: boolean
  htmlRevision: number
  hasDraft: boolean
  sound: boolean
  gestures?: CompanionGesture[]
}

export function supportsGesture(
  face: Pick<FaceState, 'kind' | 'activity' | 'calling'>,
  gesture: unknown
): gesture is CompanionGesture {
  if (face.activity !== 'idle' || face.calling || (face.kind !== 'live2d' && face.kind !== 'vrm')) {
    return false
  }
  const specific = face.kind === 'vrm' ? vrmGestures : liveGestures
  return sharedGestures.some((id) => id === gesture) || specific.some((id) => id === gesture)
}

export const restingFace: FaceState = {
  kind: 'pending',
  activity: 'idle',
  calling: false,
  tab: null,
  hasReply: false,
  htmlRevision: 0,
  hasDraft: false,
  sound: false
}
export type CompanionState = {
  revision: number
  phase: 'off' | 'inspecting' | 'confirm' | 'loading' | 'connected' | 'closing' | 'error'
  placement: Placement
  panel: boolean
  keep: boolean
  approved: boolean
  shared: boolean
  face: FaceState
  error?: string
  token?: string
}
export type CompanionAction =
  | { kind: 'status' | 'open' | 'disconnect' | 'forget' | 'dismiss' | 'restore' }
  | { kind: 'approve'; token: string; keep: boolean }
  | { kind: 'auto'; keep: boolean }
  | { kind: 'place'; placement: Placement }
  | { kind: 'tab'; tab: CompanionTab }
  | { kind: 'previewGesture'; gesture: CompanionGesture }
  | { kind: 'draft'; text: string }
  | { kind: 'sound' | 'stop' | 'voice' | 'files' | 'collapse' | 'compose' }
export type GuestAction =
  | Extract<CompanionAction, { kind: 'previewGesture' }>
  | Extract<
      CompanionAction,
      { kind: 'tab' | 'draft' | 'sound' | 'stop' | 'voice' | 'files' | 'collapse' | 'compose' }
    >
  | { kind: 'layout'; placement: Placement; dark: boolean; initial: boolean }
  | { kind: 'reply' }
export type ImpactRequest = { model: string; baseline: string; replies: string[] }
export type ImpactResult = {
  verdict: 'impact' | 'unchanged' | 'uncertain'
  reason: string
  reply: number
}
export type CompanionBridge = {
  askBrain: (input: BrainAsk) => Promise<BrainAnswer>
  cancelBrainAsk: (requestId: string) => void
  brains: (input: BrainRequest) => Promise<BrainResult>
  colleagueFolder: (input: ColleagueFolderInput) => Promise<ColleagueFolderResult>
  impactModels: () => Promise<string[]>
  compareImpact: (input: ImpactRequest) => Promise<ImpactResult>
  inspectEnvironment: () => Promise<SetupEnvironment>
  run: (action: CompanionAction) => Promise<CompanionState>
  fit: (bounds: Viewport | null, dark: boolean) => void
  reply: () => Promise<string>
  onHandoff: (receive: (text: string) => void) => () => void
  subscribe: (onChange: (state: CompanionState) => void) => () => void
}
export const maxDraftLength = 3000
// A private request also includes the companion role, approved notes and reviewed file paths.
export const maxGuidePromptLength = 12_000
export const maxReplyLength = 512 * 1024

// Treat the payload as source for review. Never parse the document into the host DOM.
export function companionHtml(reply: string): string | undefined {
  if (reply.length > maxReplyLength) {
    return
  }
  const text = reply.trim()
  const source = isHtmlDocumentCodeBlock('html', text)
    ? text
    : splitHtmlDocumentFences(text).documents.at(-1)?.trim()
  if (
    source &&
    /<\/html\s*>$/i.test(source) &&
    new TextEncoder().encode(source).length <= maxReplyLength
  ) {
    return source
  }
  return undefined
}
export const channels = {
  askBrain: 'aibo:ask-brain',
  cancelBrainAsk: 'aibo:cancel-brain-ask',
  brains: 'aibo:brains',
  colleagueFolder: 'aibo:colleague-folder',
  environment: 'aibo:setup-environment',
  impactModels: 'aibo:impact-models',
  compareImpact: 'aibo:compare-impact',
  action: 'aibo:companion',
  state: 'aibo:change',
  viewport: 'aibo:viewport',
  reply: 'aibo:reply',
  handoff: 'aibo:handoff',
  guestHandoff: 'aibo:guest-handoff',
  gesture: 'aibo:guest-gesture',
  microphone: 'aibo:guest-microphone',
  source: 'aibo:guest-source',
  feedback: 'aibo:guest-state',
  request: 'aibo:guest-action',
  response: 'aibo:guest-response'
} as const
