import type { AssistantLink } from '@aibo/protocol'

export type Target = { tabId: string; blockId?: string; channelId?: string }
export type Answer = {
  text: string
  /** The session anchor an opened page belongs to. */
  anchorId?: string
  target?: Target
  links?: AssistantLink[]
  reveal?: boolean
}
