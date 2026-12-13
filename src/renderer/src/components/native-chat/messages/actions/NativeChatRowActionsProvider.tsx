import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { lazy, Suspense, useMemo } from 'react'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectNativeChatForkSourceOpenable } from './native-chat-fork-source-openable'
import { openDesktopStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import {
  NativeChatForkContext,
  NativeChatForkedFromContext,
  NativeChatSideChatForkPointContext
} from '@/components/native-chat/messages/actions/native-chat-fork-context'
import { NativeChatRewindContext } from '@/components/native-chat/messages/actions/native-chat-rewind-context'
import { useNativeChatTabOwnerWorktreeId } from '@/components/native-chat/pane/ownership/use-native-chat-tab-owner'
import type { NativeChatStructuredViewProps } from '@/components/native-chat/native-chat-view-types'
import type { NativeChatRewindSurface } from '@/components/native-chat/messages/actions/use-native-chat-rewind-host'
import type { NativeChatPaneForks } from '@/components/native-chat/messages/actions/use-native-chat-fork'
import {
  NativeChatWaitingAgentMailContext,
  NativeChatWaitingAgentMailRowsContext,
  type NativeChatWaitingAgentMail
} from '@/components/native-chat/queue/NativeChatWaitingAgentMailActions'

const ChatSource = lazy(() => import('@/components/aibo/sessions/ChatSource'))

/** What the pane's transcript rows offer: rewind on prompts, fork on responses, the chat a
 *  "Forked from" divider opens, and Steer and Delete on other agents' waiting mail. */
export function NativeChatRowActionsProvider({
  pane,
  chat,
  forks,
  children
}: {
  pane: Pick<
    NativeChatStructuredViewProps,
    'tabId' | 'agent' | 'target' | 'sessionId' | 'isVisible' | 'isFocusedGroup'
  >
  chat: {
    rewind: { surface: NativeChatRewindSurface | undefined }
    waitingAgentMail: NativeChatWaitingAgentMail
    waitingAgentRows: readonly NativeChatMessage[]
  }
  /** The session's fork, shared with its `/fork` and `/btw` commands. */
  forks: NativeChatPaneForks
  children: React.ReactNode
}): React.JSX.Element {
  const worktreeId = useNativeChatTabOwnerWorktreeId(pane.tabId)
  const { agent, target } = pane
  // An unreachable host cannot open the source, so its divider shows plain words until it returns.
  const sourceOpenable = useAppStoreWithHostStatuses(
    (state, statuses) =>
      worktreeId !== null && selectNativeChatForkSourceOpenable(state, statuses, worktreeId, target)
  )
  // A fork and its source share a workspace and host.
  const openSource = useMemo(
    () =>
      worktreeId && sourceOpenable
        ? (sourceSessionId: string) =>
            void openDesktopStructuredSession(
              {
                kind: 'history',
                structuredSession: { sessionId: sourceSessionId, workspaceId: worktreeId },
                agent
              },
              { target, retry: 'open' }
            )
        : undefined,
    [agent, target, worktreeId, sourceOpenable]
  )
  return (
    <NativeChatRewindContext.Provider value={chat.rewind.surface}>
      <NativeChatForkContext.Provider value={forks.fork}>
        <NativeChatSideChatForkPointContext.Provider value={forks.sideChat?.reportForkPoint}>
          <NativeChatForkedFromContext.Provider value={openSource}>
            <NativeChatWaitingAgentMailContext.Provider value={chat.waitingAgentMail}>
              <NativeChatWaitingAgentMailRowsContext.Provider value={chat.waitingAgentRows}>
                {worktreeId && pane.isVisible && pane.isFocusedGroup && (
                  <Suspense fallback={null}>
                    <ChatSource
                      worktreeId={worktreeId}
                      tabId={pane.tabId}
                      sessionId={pane.sessionId}
                      agent={agent}
                      target={target}
                    />
                  </Suspense>
                )}
                {children}
              </NativeChatWaitingAgentMailRowsContext.Provider>
            </NativeChatWaitingAgentMailContext.Provider>
          </NativeChatForkedFromContext.Provider>
        </NativeChatSideChatForkPointContext.Provider>
      </NativeChatForkContext.Provider>
    </NativeChatRewindContext.Provider>
  )
}
