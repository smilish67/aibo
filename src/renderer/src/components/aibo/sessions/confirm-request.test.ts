import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type {
  AgentSessionHistoryPage,
  AgentSessionHistoryResult
} from '../../../../../shared/agent-session/agent-session-wire'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { useAreas, type Area } from '../area-store'
import { defaultHome } from '../home/home-layout'
import { defaultRecords } from '../records/model'
import { confirmRequest } from './confirm-request'
import { readDelegatedReply } from './delegated-reply'
import { SessionProblem } from './session-html'

const history = vi.hoisted(() => vi.fn<() => Promise<AgentSessionHistoryResult>>())
vi.mock('@/runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession: history
}))

const repo = { id: 'repo', path: 'fixture', displayName: 'Project', badgeColor: '', addedAt: 0 }
const tree = makeWorktree({
  id: 'repo::fixture',
  repoId: repo.id,
  path: repo.path,
  instanceId: 'one'
})
const tab: Tab = {
  id: 'tab',
  entityId: 'chat',
  worktreeId: tree.id,
  executionHostId: 'local',
  agentSessionAgent: 'codex',
  contentType: 'agent-session',
  createdAt: 12,
  groupId: 'group',
  label: 'Chat',
  customLabel: null,
  color: null,
  sortOrder: 0
}
const area: Area = {
  id: 'review',
  title: 'Review',
  project: repo.displayName,
  projectId: '["local","repo"]',
  binding: 'local|repo::fixture',
  instance: tree.instanceId,
  archived: false,
  layout: defaultHome(),
  records: defaultRecords(),
  apps: [],
  files: [],
  linkedIds: [],
  history: [],
  people: [],
  dispatches: []
}
const sent = {
  area,
  profileId: 'profile',
  worktreeId: tree.id,
  tabId: tab.id,
  sessionId: tab.entityId,
  clientMessageId: 'request',
  agent: 'codex'
}
const cursor = { epoch: 'e', sequence: 10 }
const page: AgentSessionHistoryPage = {
  sessionId: tab.entityId,
  epoch: cursor.epoch,
  direction: 'tail',
  items: [
    {
      itemId: 'orca:request',
      revision: 1,
      sequence: 10,
      observedAt: 11,
      body: { kind: 'message', role: 'user', blocks: [] }
    }
  ],
  submissions: [
    {
      clientMessageId: sent.clientMessageId,
      fence: 1,
      payloadFingerprint: 'hash',
      dispatchState: 'accepted',
      providerItemId: 'provider-echo',
      reason: null,
      submittedAt: 11,
      resolvedAt: 12,
      submittedSequence: 10,
      source: { kind: 'user' }
    }
  ],
  removedItemIds: [],
  window: { oldest: cursor, newest: cursor, nextCursor: cursor },
  hasOlder: false,
  hasNewer: false,
  working: true
}

beforeEach(() => {
  useAppStore.setState({
    activeOrcaProfileId: sent.profileId,
    orcaProfileSwitching: false,
    workspaceSessionReady: true,
    activeWorktreeId: 'foreground',
    activeWorkspaceExecutionHostId: 'local',
    repos: [repo],
    worktreesByRepo: { repo: [tree] },
    unifiedTabsByWorktree: { [tree.id]: [tab] }
  })
  useAreas.setState({ ready: true, profileId: sent.profileId, areas: [area] })
  history.mockReset().mockResolvedValue({ ok: true, page })
})

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAreas.setState(useAreas.getInitialState(), true)
})

it('confirms a background request before linking the tab without granting access to replies', async () => {
  await expect(confirmRequest(sent)).resolves.toBe('accepted')
  const signal = new AbortController().signal
  await expect(readDelegatedReply(tab, 'token', signal)).rejects.toBeInstanceOf(SessionProblem)
  expect(history).toHaveBeenCalledTimes(1)
  expect(useAppStore.getState().activeWorktreeId).toBe('foreground')
})

it('requires the original link throughout a resumed background request', async () => {
  const linked = { ...area, linkedIds: [tab.id] }
  const resumed = { ...sent, area: linked, createdAt: tab.createdAt }
  useAreas.setState({ areas: [linked] })
  await expect(confirmRequest(resumed)).resolves.toBe('accepted')
  const pending = confirmRequest(resumed)
  useAreas.setState({ areas: [area] })
  useAreas.setState({ areas: [linked] })
  await expect(pending).resolves.toBe('unconfirmed')
})

it('discards an in-flight receipt even after the tab or profile is restored', async () => {
  const pending = confirmRequest(sent)
  useAppStore.setState({ unifiedTabsByWorktree: {} })
  useAppStore.setState({ unifiedTabsByWorktree: { [tree.id]: [tab] } })
  await expect(pending).resolves.toBe('unconfirmed')
  const second = confirmRequest(sent)
  useAppStore.setState({ activeOrcaProfileId: 'other' })
  useAppStore.setState({ activeOrcaProfileId: sent.profileId })
  await expect(second).resolves.toBe('unconfirmed')
  expect(history).toHaveBeenCalledTimes(2)
})
