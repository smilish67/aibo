import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useAppStore } from '@/store'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { useCatalog } from '../area-catalog'
import { matchesArea, type Area } from '../area-store'
import { matchesSource, type SessionSnapshot } from '../session-archive/metadata'
import { currentSessionTab, openAreaSession } from '../sessions/area-session-tabs'
import type { Entry } from './entries'

function sameChat(session: SessionSnapshot, tab?: Tab) {
  return (
    session.kind === 'chat' &&
    tab?.contentType === 'agent-session' &&
    session.host === 'local' &&
    tab.executionHostId === 'local' &&
    session.id === tab.id &&
    session.worktreeId === tab.worktreeId &&
    session.agent === tab.agentSessionAgent &&
    session.createdAt === tab.createdAt &&
    session.entityId === tab.entityId
  )
}

function awaitingQuestion(session: SessionSnapshot) {
  const feed = getStructuredAgentSessionStatusFeed({ kind: 'local' })
  if (feed.getSessionObservation(session.entityId) !== 'live') {
    return false
  }
  const row = feed.getSnapshot().get(session.entityId)
  return (
    row?.workspaceId === session.worktreeId &&
    row.sessionId === session.entityId &&
    row.agent === session.agent &&
    (row.awaitsAnswer === true ||
      (row.status === 'attention' &&
        (row.attentionAsksOnlyQuestions === true || !!row.awaitsBlockingQuestion)))
  )
}

export function openQuestion(session: SessionSnapshot) {
  if (
    !sameChat(session, currentSessionTab(session.worktreeId, session.id)) ||
    !awaitingQuestion(session)
  ) {
    return false
  }
  openAreaSession(session.worktreeId, session.id)
  return true
}

export function useQuestions(areas: Area[]): Entry[] {
  const { workspace } = useCatalog()
  const tabs = useAppStore((state) =>
    workspace?.host === 'local' && state.activeWorktreeId === workspace.id
      ? state.unifiedTabsByWorktree[workspace.id]
      : undefined
  )
  const candidates = useMemo(() => {
    if (!tabs || !workspace) {
      return []
    }
    const linked = new Map<string, { area: Area; session: SessionSnapshot }>()
    const chats = new Map<string, Tab>()
    const duplicates = new Set<string>()
    const seen = new Set<string>()
    for (const tab of tabs) {
      if (chats.has(tab.id)) {
        duplicates.add(tab.id)
      }
      chats.set(tab.id, tab)
      if (tab.contentType === 'agent-session') {
        if (seen.has(tab.entityId)) {
          duplicates.add(tab.entityId)
        }
        seen.add(tab.entityId)
      }
    }
    for (const area of areas) {
      if (area.archived || !matchesArea(area, workspace) || !area.linkedIds.length) {
        continue
      }
      const ids = new Set(area.linkedIds)
      for (const session of area.history) {
        if (
          !ids.has(session.id) ||
          duplicates.has(session.id) ||
          duplicates.has(session.entityId) ||
          !matchesSource(session, workspace) ||
          !sameChat(session, chats.get(session.id))
        ) {
          continue
        }
        linked.set(session.entityId, { area, session })
      }
    }
    return [...linked.values()]
  }, [areas, tabs, workspace])
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!candidates.length) {
        return () => {}
      }
      const feed = getStructuredAgentSessionStatusFeed({ kind: 'local' })
      const release = feed.activate()
      const stops = candidates.map(({ session }) => feed.subscribeSession(session.entityId, notify))
      return () => {
        for (const stop of stops) {
          stop()
        }
        release()
      }
    },
    [candidates]
  )
  // Read only question flags, never the prompt, approval, transcript, or live tab label.
  const flags = useSyncExternalStore(subscribe, () =>
    candidates.map(({ session }) => (awaitingQuestion(session) ? '1' : '0')).join('')
  )
  return useMemo(
    () =>
      candidates.flatMap(({ area, session }, i): Entry[] =>
        flags[i] === '1'
          ? [
              {
                areaId: area.id,
                location: [area.project, area.title].filter(Boolean).join(' / '),
                title: session.title,
                detail: session.agent,
                section: 'questions',
                kind: 'sessions',
                key: session.id,
                session
              }
            ]
          : []
      ),
    [candidates, flags]
  )
}
