import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { beginStructuredAgentSessionProvisionalLaunch } from '@/lib/agent-session/structured-agent-session-provisional-tab'
import { sendMessageToAgent } from '@/lib/agent-session/messaging/agent-message-send'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { workspaceCatalog } from '../area-catalog'
import { createArea, updateArea, useAreas } from '../area-store'
import { readBrainModels } from '../colleagues/brain-catalog'
import type { Colleague } from '../colleagues/model'
import { dispatchSchema, savePeople, type Dispatch } from './delegation'
import { approvedKnowledge, sentEdition } from '../knowledge/model'
import { promoteDraft } from '../records/model'
import { guideResume, sendGuideRequest } from './guide-delivery'
import { DeliveryUncertain, type SessionAgents } from './session-actions'
import { SessionProblem } from './session-html'

vi.mock('../colleagues/brain-catalog', () => ({ readBrainModels: vi.fn() }))
vi.mock('@/lib/agent-session/structured-agent-session-provisional-tab', () => ({
  beginStructuredAgentSessionProvisionalLaunch: vi.fn()
}))
vi.mock('@/lib/agent-session/messaging/agent-message-send', () => ({ sendMessageToAgent: vi.fn() }))

const person: Colleague = {
  id: 'one',
  name: '하루',
  agent: 'codex',
  instructions: '자막을 검토해 줘'
}
const agents: SessionAgents = {
  host: 'local',
  chats: ['codex'],
  terminals: [],
  terminalPending: false,
  preferred: 'codex'
}
const worktreeId = 'repo::/review'
const repo = { id: 'repo', path: '/review', displayName: 'Project', badgeColor: '', addedAt: 0 }
const tree = makeWorktree({ id: worktreeId, repoId: repo.id, path: repo.path, instanceId: 'first' })
const draft = {
  draft: 'Ticket text',
  draftKey: '0c882733-d88e-41e8-9d7a-beaa15409af3',
  draftOrigin: { kind: 'tickets', id: 'unrelated', title: 'Private ticket' }
} as const
const tab: Tab = {
  id: 'tab',
  entityId: 'chat',
  worktreeId,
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
const second: Tab = { ...tab, id: 'second', entityId: 'another' }
const first: Dispatch = {
  token: 'c58fbc07-89b0-4030-9907-e30e0c926493',
  directLabel: 'First',
  personId: person.id,
  sender: person.name,
  agent: person.agent,
  tabId: tab.id,
  sessionId: tab.entityId,
  host: tab.executionHostId,
  worktreeId,
  createdAt: tab.createdAt,
  at: 14
}
const later: Dispatch = {
  ...first,
  token: '5ce42fc8-9996-4834-bc19-235ff39fa28b',
  tabId: second.id,
  sessionId: second.entityId,
  directLabel: 'Second',
  at: 16
}

function snapshot() {
  const area = useAreas.getState().areas[0]
  return {
    area,
    profileId: 'profile',
    workspace: workspaceCatalog(useAppStore.getState())[0],
    person,
    agents,
    text: '  질문\n하나  '
  }
}

beforeEach(() => {
  useAppStore.setState({
    activeOrcaProfileId: 'profile',
    activeWorktreeId: 'other',
    workspaceSessionReady: true,
    repos: [repo],
    worktreesByRepo: { repo: [tree] },
    unifiedTabsByWorktree: { [worktreeId]: [tab, second] }
  })
  useAreas.setState({ ready: true, profileId: 'profile' })
  const area = createArea(workspaceCatalog(useAppStore.getState())[0], 'Review')
  updateArea(area.id, {
    people: [person],
    ...draft,
    linkedIds: [tab.id, second.id],
    dispatches: [later, first]
  })
})
afterEach(() => {
  vi.resetAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAreas.setState(useAreas.getInitialState(), true)
})

function available(token?: string) {
  const { workspace, area } = snapshot()
  return guideResume(
    useAppStore.getState(),
    workspace,
    area,
    useAreas.getState().areas,
    person,
    token
  )
}

it('does not infer consent to resume from a single direct chat when a model is selected', () => {
  const chosen = { ...person, chatModel: 'review/v2' }
  updateArea(snapshot().area.id, { people: [chosen], dispatches: [later] })
  const { area, workspace } = snapshot()
  const state = useAppStore.getState()
  const areas = useAreas.getState().areas
  expect(guideResume(state, workspace, area, areas, chosen)).toBeUndefined()
  expect(guideResume(state, workspace, area, areas, chosen, later.token)).toEqual(later)
})

it.each(['rejected', 'unconfirmed'] as const)(
  'requires explicit selection after a %s request without falling back to an older chat',
  (acceptance) => {
    const current = { ...later, acceptance }
    updateArea(snapshot().area.id, { dispatches: [current, first] })
    expect(available()).toBeUndefined()
    expect(available(current.token)).toBe(current)
  }
)

it('keeps an accepted direct chat eligible for automatic continuation', () => {
  const current = { ...later, acceptance: 'accepted' as const }
  updateArea(snapshot().area.id, { dispatches: [current] })
  expect(available()).toBe(current)
})

it('never persists private requests as channel or ticket assignments', () => {
  expect(dispatchSchema.safeParse({ ...first, origin: draft.draftOrigin }).success).toBe(false)
  expect(dispatchSchema.safeParse({ ...first, groupId: later.token }).success).toBe(false)
})

it('starts a fresh private chat in the background and preserves unrelated drafts even when they change during admission', async () => {
  const args = snapshot()
  const fresh = { ...tab, id: 'new', entityId: 'fresh' }
  vi.mocked(beginStructuredAgentSessionProvisionalLaunch).mockImplementationOnce((launch) => {
    updateArea(args.area.id, { draft: 'A later draft' })
    if (!launch.hooks.beforeCreate?.()) {
      return null
    }
    useAppStore.setState({ unifiedTabsByWorktree: { [worktreeId]: [tab, second, fresh] } })
    launch.onTabOpenSettled?.(fresh.id)
    return {
      tab: null,
      sessionId: null,
      cancel: () => {},
      settlement: Promise.resolve({ kind: 'structured', sessionId: fresh.entityId }),
      promptDeliveryResult: Promise.resolve({
        delivered: true,
        failureNotified: false,
        clientMessageId: 'id'
      })
    }
  })
  const sent = await sendGuideRequest(args)
  expect(dispatchSchema.parse(sent)).toMatchObject({
    directLabel: '질문 하나',
    sessionId: 'fresh',
    personId: person.id
  })
  expect(sent.origin).toBeUndefined()
  expect(sent.groupId).toBeUndefined()
  expect(snapshot().area).toMatchObject({ ...draft, draft: 'A later draft' })
  expect(available(sent.token)).toBe(sent)
})

it('resumes an older private tab only with its explicit current token, never duplicating a pending request', async () => {
  expect(available()).toBe(later)
  expect(available(first.token)).toBe(first)
  vi.mocked(sendMessageToAgent).mockResolvedValue({ status: 'sent', clientMessageId: 'exact' })
  const args = { ...snapshot(), resumeToken: first.token }
  const pending = sendGuideRequest(args)
  await expect(sendGuideRequest(args)).rejects.toBeInstanceOf(SessionProblem)
  const row = await pending
  expect(row).toMatchObject({
    clientMessageId: 'exact',
    sessionId: 'chat',
    tabId: 'tab',
    directLabel: '질문 하나'
  })
  expect(available(first.token)).toBeUndefined()
  await expect(sendGuideRequest(args)).rejects.toBeInstanceOf(SessionProblem)
  expect(snapshot().area).toMatchObject(draft)
  expect(snapshot().area.dispatches).toHaveLength(3)
})

it.each(['channel', 'ticket', 'closed', 'shared', 'reassigned', 'changed host'])(
  'does not fall back when the latest chat becomes %s',
  async (problem) => {
    const args = snapshot()
    if (problem === 'closed') {
      useAppStore.setState({ unifiedTabsByWorktree: { [worktreeId]: [tab] } })
    } else if (problem === 'shared') {
      useAreas.setState({
        areas: [args.area, { ...args.area, id: 'other', linkedIds: [second.id], dispatches: [] }]
      })
    } else if (problem === 'changed host') {
      useAppStore.setState({
        unifiedTabsByWorktree: {
          [worktreeId]: [tab, { ...second, executionHostId: 'runtime:other' }]
        }
      })
    } else if (problem === 'reassigned') {
      updateArea(args.area.id, {
        dispatches: [{ ...later, token: 'other', personId: 'other' }, later, first]
      })
    } else {
      updateArea(args.area.id, {
        dispatches: [
          {
            ...later,
            directLabel: undefined,
            origin: {
              kind: problem === 'channel' ? 'channels' : 'tickets',
              id: 'other',
              title: 'Public'
            }
          },
          first
        ]
      })
    }
    expect(available()).toBeUndefined()
    expect(available(later.token)).toBeUndefined()
    await expect(sendGuideRequest({ ...args, resumeToken: later.token })).rejects.toBeInstanceOf(
      SessionProblem
    )
  }
)

it('does not attach a receipt to a chat shared during a private send', async () => {
  const args = snapshot()
  vi.mocked(sendMessageToAgent).mockResolvedValue({ status: 'sent', clientMessageId: 'exact' })
  const pending = sendGuideRequest({ ...args, resumeToken: later.token })
  useAreas.setState({ areas: [args.area, { ...args.area, id: 'other', dispatches: [] }] })
  await expect(pending).rejects.toBeInstanceOf(DeliveryUncertain)
  expect(snapshot().area.dispatches).toEqual([later, first])
})

it('binds a request to the reviewed approval and never substitutes a later decision in its receipt', async () => {
  const { area } = snapshot()
  const draft = {
    title: '자막',
    body: '두 줄 이내',
    citation: '검토표 7항',
    directReply: { request: '내 첫 질문', quote: '비공개 답변', attribution: '유나 · 이전 모델' }
  }
  const original = promoteDraft({ id: 'layout', draft, versions: [] }, 400)
  const notes = [{ ...original, draft: { ...draft, body: '비공개 초안' } }]
  const knowledgeKeys = [approvedKnowledge(notes)[0].key]
  updateArea(area.id, { records: { ...area.records, notes } })
  const args = { ...snapshot(), resumeToken: first.token, knowledgeKeys }
  vi.mocked(sendMessageToAgent).mockResolvedValue({ status: 'sent', clientMessageId: 'retained' })
  const sent = dispatchSchema.parse(await sendGuideRequest(args))
  const outgoing = vi.mocked(sendMessageToAgent).mock.calls.at(-1)?.[0].prompt
  expect(outgoing).toContain('두 줄 이내')
  expect(outgoing).toContain('검토표 7항')
  expect(outgoing).not.toMatch(/비공개|이전 모델|내 첫 질문|directReply|attribution/u)
  expect(sent.knowledgeKeys).toEqual(knowledgeKeys)
  expect(JSON.stringify(sent)).not.toContain('두 줄 이내')
  const next = promoteDraft(notes[0], 500)
  const reviewed = sentEdition([next], sent.knowledgeKeys![0])
  expect(reviewed).toMatchObject({ current: false, entry: { version: 1, body: '두 줄 이내' } })
  expect(
    sentEdition([{ ...next, versions: next.versions.slice(1) }], knowledgeKeys[0])
  ).toBeUndefined()
  expect(sentEdition([next, next], knowledgeKeys[0])).toBeUndefined()
  expect(sentEdition([next], 'invalid')).toBeUndefined()
  updateArea(area.id, { records: { ...area.records, notes: [next] } })
  await expect(
    sendGuideRequest({ ...snapshot(), resumeToken: sent.token, knowledgeKeys })
  ).rejects.toThrow(/아르카디아/)
})

it('invalidates a pinned source that receives new evidence while a new chat is being admitted', async () => {
  const { area } = snapshot()
  const source = {
    kind: 'channels' as const,
    id: 'thread',
    title: '비교',
    quote: '채널 원문',
    replyCount: 0,
    at: 1
  }
  const draft = { title: '자막', body: '두 줄 이내', citation: '검토표 7항', source }
  const note = promoteDraft({ id: 'layout', draft, versions: [] }, 400)
  const key = approvedKnowledge([note])[0].key
  const thread = { id: 'thread', at: 1, text: '채널 원문', replies: [] }
  const channel = { id: 'c', title: '비교', areaIds: [area.id], threads: [thread] }
  useAreas.setState({ channels: { channels: [channel] } })
  updateArea(area.id, {
    records: {
      ...area.records,
      notes: [{ ...note, standard: key, watch: { enabled: true, through: 0 } }]
    }
  })
  vi.mocked(beginStructuredAgentSessionProvisionalLaunch).mockImplementationOnce((launch) => {
    const updated = {
      ...thread,
      replies: [{ id: 'reply', text: '정정합니다. 세 줄로 변경', at: 500 }]
    }
    useAreas.setState({ channels: { channels: [{ ...channel, threads: [updated] }] } })
    if (launch.hooks.beforeCreate?.()) {
      throw new Error('The stale approval was admitted')
    }
    return null
  })
  await expect(sendGuideRequest({ ...snapshot(), knowledgeKeys: [key] })).rejects.toThrow(
    '채팅을 시작할 수 없습니다.'
  )
  expect(snapshot().area.dispatches).toEqual([later, first])
})

it('uses the original chat only by explicit choice and does not claim a model override there', async () => {
  const { area } = snapshot()
  const chosen = { ...person, chatModel: 'review/v2' }
  const original = { ...later, requestedModel: 'review/v1' }
  updateArea(area.id, { dispatches: [original, first] })
  updateArea(area.id, savePeople(snapshot().area, [chosen]))
  const args = { ...snapshot(), person: chosen }
  expect(args.area.dispatches[0]).toEqual(original)
  const selected = guideResume(
    useAppStore.getState(),
    args.workspace,
    args.area,
    useAreas.getState().areas,
    chosen,
    original.token
  )
  expect(selected).toEqual(original)
  vi.mocked(sendMessageToAgent).mockResolvedValueOnce({
    status: 'sent',
    clientMessageId: 'continued'
  })
  const sent = await sendGuideRequest({ ...args, resumeToken: original.token })
  expect(sent).toMatchObject({
    sessionId: 'another',
    tabId: 'second',
    clientMessageId: 'continued'
  })
  expect(sent.requestedModel).toBeUndefined()
  expect(snapshot().area.dispatches.slice(1)).toEqual([original, first])
})

it('starts a new chat for a model choice even when a previous direct conversation exists', async () => {
  const chosen = { ...person, chatModel: 'review/v2' }
  updateArea(snapshot().area.id, { people: [chosen] })
  vi.mocked(readBrainModels).mockResolvedValueOnce([{ id: 'review/v2', label: 'Review' }])
  const fresh = { ...tab, id: 'fresh-tab', entityId: 'fresh-chat' }
  vi.mocked(beginStructuredAgentSessionProvisionalLaunch).mockImplementationOnce((launch) => {
    if (!launch.hooks.beforeCreate?.()) {
      return null
    }
    useAppStore.setState({ unifiedTabsByWorktree: { [worktreeId]: [tab, second, fresh] } })
    launch.onTabOpenSettled?.(fresh.id)
    return {
      tab: null,
      sessionId: null,
      cancel: () => {},
      settlement: Promise.resolve({ kind: 'structured', sessionId: fresh.entityId }),
      promptDeliveryResult: Promise.resolve({
        delivered: true,
        failureNotified: false,
        clientMessageId: 'first-send'
      })
    }
  })
  const sent = await sendGuideRequest({ ...snapshot(), person: chosen })
  expect(sent).toMatchObject({
    requestedModel: 'review/v2',
    sessionId: 'fresh-chat',
    tabId: 'fresh-tab',
    clientMessageId: 'first-send'
  })
  expect(snapshot().area.dispatches).toEqual([sent, later, first])
})
