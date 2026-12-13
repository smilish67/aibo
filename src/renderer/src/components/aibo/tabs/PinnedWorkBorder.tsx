import { useLayoutEffect } from 'react'
import { create } from 'zustand'

type Chat = { worktreeId: string; tabId: string; sessionId: string }

const useWorkingChat = create<Chat | null>(() => null)

export function useMarkWorkingChat(request: Chat | undefined) {
  useLayoutEffect(() => {
    if (!request) {
      return
    }
    const { worktreeId, tabId, sessionId } = request
    const chat = { worktreeId, tabId, sessionId }
    useWorkingChat.setState(chat, true)
    return () => {
      if (useWorkingChat.getState() === chat) {
        useWorkingChat.setState(null, true)
      }
    }
  }, [request])
}

export function PinnedWorkBorder({ worktreeId, tabId, sessionId }: Chat) {
  const marked = useWorkingChat(
    (chat) =>
      chat?.worktreeId === worktreeId && chat.tabId === tabId && chat.sessionId === sessionId
  )
  return marked ? (
    <span
      aria-hidden
      data-aibo-working=""
      className="pointer-events-none absolute inset-0 rounded-[calc(var(--radius-md)-1px)] border border-agent-working-text/65 forced-colors:border-[Highlight]"
    />
  ) : null
}
