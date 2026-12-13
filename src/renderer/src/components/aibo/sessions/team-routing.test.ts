import { expect, it } from 'vitest'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { WorkspaceLink } from '../area-catalog'
import type { Colleague } from '../colleagues/model'
import type { Dispatch, RequestOrigin } from './delegation'
import { requestChatTab, teamChatTab, teamResume } from './team-routing'

const workspace: WorkspaceLink = {
  id: 'background',
  host: 'runtime:studio',
  key: 'studio-background',
  title: 'Subtitle review',
  project: 'Aibo',
  projectId: 'project'
}
const tab: Tab = {
  id: 'tab',
  entityId: 'conversation',
  contentType: 'agent-session',
  agentSessionAgent: 'codex',
  executionHostId: 'runtime:studio',
  worktreeId: 'background',
  createdAt: 10,
  label: 'Review',
  customLabel: null,
  color: null,
  groupId: 'group',
  sortOrder: 0
}
const person: Colleague = { id: 'haru', name: '하루', instructions: '', agent: 'codex' }
const origin: RequestOrigin = {
  kind: 'channels',
  channelId: 'production',
  id: 'episode',
  title: 'Review',
  sourceRevision: 'current'
}
const prior: Dispatch = {
  token: '6485762e-2e63-4b6d-b293-d31ccbd044e5',
  sender: '하루',
  at: 20,
  personId: 'haru',
  agent: 'codex',
  tabId: 'tab',
  createdAt: 10,
  sessionId: 'conversation',
  host: 'runtime:studio',
  worktreeId: 'background',
  origin: { ...origin, sourceRevision: 'previous' }
}
const area = { id: 'review', linkedIds: ['tab'], dispatches: [prior] }

function state(...tabs: Tab[]) {
  return {
    activeWorktreeId: 'foreground',
    unifiedTabsByWorktree: {
      background: tabs,
      foreground: [{ ...tab, worktreeId: 'foreground', entityId: 'unrelated' }]
    }
  }
}

it('resumes the linked colleague in its own inactive workspace for a follow-up in the same thread', () => {
  const result = teamResume(state(tab), workspace, area, [area], person, origin)
  expect(result?.tab).toBe(tab)
  expect(result?.row).toBe(prior)
})

it('checks a new request before the area links its chat without allowing a resume', () => {
  const fresh = { ...area, linkedIds: [], dispatches: [] }
  const sent = { tabId: tab.id, sessionId: tab.entityId, agent: person.agent }
  const check = (...tabs: Tab[]) => requestChatTab(state(...tabs), workspace, fresh, [fresh], sent)
  expect(check(tab)).toBe(tab)
  expect(teamChatTab(state(tab), workspace, fresh, [fresh], tab.id)).toBeUndefined()
  expect(check({ ...tab, worktreeId: 'foreground' })).toBeUndefined()
  expect(check({ ...tab, executionHostId: 'local' })).toBeUndefined()
  expect(check({ ...tab, entityId: 'another' })).toBeUndefined()
  expect(check({ ...tab, agentSessionAgent: 'claude' })).toBeUndefined()
  expect(check(tab, { ...tab, id: 'alias' })).toBeUndefined()
  expect(check(tab, tab)).toBeUndefined()
  expect(requestChatTab(state(tab), workspace, area, [area], sent)).toBeUndefined()
  expect(requestChatTab(state(tab), workspace, fresh, [fresh], prior)).toBeUndefined()
})

it('checks a resumed request only while the original linked tab remains exclusive', () => {
  const shared = { ...area, id: 'other' }
  expect(requestChatTab(state(tab), workspace, area, [area], prior)).toBe(tab)
  expect(requestChatTab(state(tab), workspace, area, [area, shared], prior)).toBeUndefined()
  const replaced = { ...tab, createdAt: tab.createdAt + 1 }
  expect(requestChatTab(state(replaced), workspace, area, [area], prior)).toBeUndefined()
})

it('rejects a shared tab, wrong host and ambiguous conversation or tab identity', () => {
  const shared = { ...area, id: 'other' }
  expect(teamChatTab(state(tab), workspace, area, [area, shared], tab.id)).toBeUndefined()
  expect(teamChatTab(state(tab, tab), workspace, area, [area], tab.id)).toBeUndefined()
  expect(
    teamChatTab(state({ ...tab, executionHostId: 'local' }), workspace, area, [area], tab.id)
  ).toBeUndefined()
  expect(
    teamChatTab(state(tab, { ...tab, id: 'alias' }), workspace, area, [area], tab.id)
  ).toBeUndefined()
  expect(
    teamChatTab(state(tab, { ...tab, entityId: 'other' }), workspace, area, [area], tab.id)
  ).toBeUndefined()
})

it('does not reuse a replacement tab or a conversation claimed by another colleague', () => {
  expect(
    teamResume(state({ ...tab, createdAt: 11 }), workspace, area, [area], person, origin)
  ).toBeUndefined()
  expect(
    teamResume(state({ ...tab, entityId: 'new' }), workspace, area, [area], person, origin)
  ).toBeUndefined()
  expect(
    teamResume(state(tab), workspace, area, [area], person, { ...origin, channelId: 'other' })
  ).toBeUndefined()
  const newer = {
    ...prior,
    token: '5b1e7908-3fce-48e8-bcd2-96939c6024eb',
    personId: 'mina',
    sender: '민아',
    at: 21
  }
  const reassigned = { ...area, dispatches: [newer, prior] }
  expect(
    teamResume(state(tab), workspace, reassigned, [reassigned], person, origin)
  ).toBeUndefined()
})
