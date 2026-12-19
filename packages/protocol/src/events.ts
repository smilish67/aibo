import { z } from 'zod'
import { Id, CardType, Payload, Emotion, AnchorStatus, spotlightDuration } from './domain.ts'

const target = { projectId: Id }
const scoped = { ...target, areaId: Id.optional() }
const blockIds = z.array(Id).max(256)
export const CanvasToAiboEvent = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('canvas:selection_changed'),
    ...scoped,
    blockIds,
    summaries: z.array(z.string().max(4096)).max(256)
  }),
  z.strictObject({
    type: z.literal('canvas:ask_amadeus'),
    ...scoped,
    blockIds,
    prompt: z.string().max(32_768).optional()
  }),
  z.strictObject({ type: z.literal('canvas:promote_artifact'), ...scoped, blockId: Id })
])
export type CanvasToAiboEvent = z.infer<typeof CanvasToAiboEvent>
export const Spotlight = z.strictObject({
  type: z.literal('aibo:spotlight'),
  areaId: Id.optional(),
  channelId: Id.optional(),
  ...target,
  tabId: Id,
  blockId: Id.optional(),
  durationMs: z.literal(spotlightDuration)
})
export const AiboToCanvasEvent = z.discriminatedUnion('type', [
  Spotlight,
  z.strictObject({
    type: z.literal('aibo:insert_card'),
    ...scoped,
    cardType: CardType,
    payload: Payload
  })
])
export type AiboToCanvasEvent = z.infer<typeof AiboToCanvasEvent>
export const VoiceFrame = z.strictObject({
  type: z.literal('voice:frame'),
  sessionId: Id,
  seq: z.int().nonnegative(),
  tsMs: z.int().nonnegative(),
  rms: z.number().min(0).max(1),
  viseme: z.string().max(32),
  emotion: Emotion,
  captionDelta: z.string().max(4096)
})
export type VoiceFrame = z.infer<typeof VoiceFrame>
export const Challenge = z.strictObject({
  type: z.literal('auth:2fa_required'),
  challengeId: Id,
  ...target,
  anchorId: Id,
  expiresAt: z.iso.datetime(),
  label: z.string().max(200)
})
export const ServerEvent = z.discriminatedUnion('type', [
  ...AiboToCanvasEvent.options,
  VoiceFrame,
  Challenge,
  z.object({ type: z.literal('ws:ready'), userId: Id, workspaceId: Id }),
  z.object({
    type: z.literal('auth:approval_required'),
    approvalId: Id,
    label: z.string(),
    projectId: Id.optional()
  }),
  z.object({ type: z.literal('auth:resolved'), id: Id }),
  z.object({ type: z.literal('anchor:updated'), ...scoped, anchorId: Id, status: AnchorStatus }),
  z.object({
    type: z.literal('anchor:takeover'),
    areaId: Id.optional(),
    ...target,
    anchorId: Id,
    tabId: Id,
    url: z.string().optional()
  }),
  z.object({
    type: z.literal('aibo:reply'),
    ...target,
    areaId: Id.optional(),
    anchorId: Id.optional(),
    text: z.string()
  }),
  z.object({ type: z.literal('board:changed'), ...scoped, blockId: Id }),
  z.object({ type: z.literal('project:changed'), ...target }),
  z.object({ type: z.literal('channel:message'), channelId: Id, message: Payload }),
  z.object({ type: z.literal('channel:changed'), channelId: Id, messageId: Id.optional() }),
  z.object({ type: z.literal('issue:changed'), ...target, issueId: Id }),
  z.object({ type: z.literal('character:active'), handle: Id }),
  z.object({ type: z.literal('app:changed'), appId: Id }),
  z.object({ type: z.literal('arcadia:question'), questionId: Id }),
  z.object({
    type: z.literal('auth:notice'),
    label: z.string(),
    // A mounted surface can provide the outcome and Undo in a single notice.
    feedbackSurface: z.enum(['issues', 'document']).optional()
  }),
  z.object({ type: z.literal('google:reauth') }),
  z.object({ type: z.literal('ws:error'), code: Id }),
  z.object({ type: z.literal('ws:pong') })
])
export type ServerEvent = z.infer<typeof ServerEvent>
export const ClientEvent = z.discriminatedUnion('type', [
  ...CanvasToAiboEvent.options,
  z.strictObject({ type: z.literal('ws:ping') })
])
export type ClientEvent = z.infer<typeof ClientEvent>
