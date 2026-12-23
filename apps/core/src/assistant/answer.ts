import type { AssistantLink } from '@aibo/protocol'

export type Target = { tabId: string; blockId?: string; channelId?: string }
export type Answer = {
  text: string
  target?: Target
  links?: AssistantLink[]
  reveal?: boolean
}
