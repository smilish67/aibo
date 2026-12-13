import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import {
  beginStructuredAgentSessionProvisionalLaunch,
  type ProvisionalLaunchArgs
} from '@/lib/agent-session/structured-agent-session-provisional-tab'
import type { StructuredAgentLaunchSettlement } from '@/lib/agent-session/launch/continuation/structured-agent-launch-settlement'
import type { StructuredPromptDeliveryResult } from '@/lib/agent-session/launch/structured-agent-session-launch-callers'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { workspaceCatalog } from '../area-catalog'
import { createArea, updateArea, useAreas } from '../area-store'
import type { Colleague } from '../colleagues/model'
import type { Channel, Thread } from '../records/model'
import { channelOrigin } from './delegation'
import { deliverRequest } from './deliver'
import { DeliveryUncertain, startChat, type SessionAgents } from './session-actions'
import { SessionProblem } from './session-html'

vi.mock('@/lib/agent-session/structured-agent-session-provisional-tab', () => ({
  beginStructuredAgentSessionProvisionalLaunch: vi.fn()
}))

const worktreeId = 'repo::/fixture'
const repo = { id: 'repo', path: '/fixture', displayName: 'Project', badgeColor: '', addedAt: 0 }
const tree = makeWorktree({ id: worktreeId, repoId: repo.id, path: repo.path, instanceId: 'first' })
const agents: SessionAgents = {
  host: 'local',
  chats: ['codex'],
  terminals: [],
  terminalPending: false,
  preferred: 'codex'
}
const author: Colleague = {
  id: 'review',
  name: 'Haru',
  agent: 'codex',
  instructions: 'Review the change.'
}
const editor: Colleague = { ...author, id: 'edit', name: 'Mina' }
const thread: Thread = { id: 'post', text: 'Review B', at: 100, replies: [] }
const channel: Channel = { id: 'channel', title: 'Release', threads: [thread], areaIds: [] }
const team = '00162fb2-435e-4746-b610-83aec1d0b663'

beforeEach(() => {
  useAppStore.setState({
    activeOrcaProfileId: 'profile',
    activeWorktreeId: worktreeId,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: 'local',
    workspaceSessionReady: true,
    repos: [repo],
    worktreesByRepo: { repo: [tree] }
  })
  useAreas.setState({ ready: true, profileId: 'profile', channels: { channels: [channel] } })
  const area = createArea(workspaceCatalog(useAppStore.getState())[0], 'Review')
  updateArea(area.id, { people: [author, editor] })
})
afterEach(() => {
  vi.mocked(beginStructuredAgentSessionProvisionalLaunch).mockReset()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAreas.setState(useAreas.getInitialState(), true)
})

function current() {
  return useAreas.getState().areas[0]
}

function tab(id: string): Tab {
  return {
    id,
    entityId: `session-${id}`,
    worktreeId,
    executionHostId: 'local',
    agentSessionAgent: 'codex',
    contentType: 'agent-session',
    createdAt: 120,
    groupId: 'group',
    label: 'Review',
    customLabel: null,
    color: null,
    sortOrder: 0
  }
}

function publish(...tabs: Tab[]) {
  useAppStore.setState({ unifiedTabsByWorktree: { [worktreeId]: tabs } })
}

// Host admission, the prompt receipt and layout publication are independent boundaries.
function pendingLaunch() {
  const admission = Promise.withResolvers<ProvisionalLaunchArgs>()
  const settlement = Promise.withResolvers<StructuredAgentLaunchSettlement>()
  const delivery = Promise.withResolvers<StructuredPromptDeliveryResult>()
  vi.mocked(beginStructuredAgentSessionProvisionalLaunch).mockImplementationOnce((args) => {
    admission.resolve(args)
    return {
      tab: null,
      sessionId: null,
      cancel: () => {},
      settlement: settlement.promise,
      promptDeliveryResult: delivery.promise
    }
  })
  return {
    admission: (caller: Promise<unknown>) =>
      Promise.race([
        admission.promise,
        caller.then(() => {
          throw new Error('The dispatch finished before host admission.')
        })
      ]),
    reject() {
      settlement.resolve({ kind: 'cancelled', sessionId: null })
      delivery.resolve({ delivered: false, failureNotified: false })
    },
    async delivered(id: string) {
      settlement.resolve({ kind: 'structured', sessionId: `session-${id}` })
      await settlement.promise
      delivery.resolve({
        delivered: true,
        failureNotified: false,
        clientMessageId: `submission-${id}`
      })
      await delivery.promise
    }
  }
}

function assign(person = author) {
  return deliverRequest(
    current(),
    worktreeId,
    { agent: 'codex' },
    thread.text,
    agents,
    person,
    channelOrigin(channel, thread),
    team
  )
}

it('keeps a successful send associated with its delayed layout tab and native submission', async () => {
  const pending = pendingLaunch()
  const sent = assign()
  const launch = await pending.admission(sent)
  await pending.delivered('later')
  publish(tab('later'))
  launch.onTabOpenSettled?.('later')
  await sent
  expect(current().linkedIds).toEqual(['later'])
  expect(current().dispatches).toMatchObject([
    {
      personId: 'review',
      tabId: 'later',
      sessionId: 'session-later',
      clientMessageId: 'submission-later'
    }
  ])
})

it.each(['missing', 'different conversation', 'different host', 'terminal'] as const)(
  'does not link a %s tab after an accepted prompt',
  async (problem) => {
    const pending = pendingLaunch()
    const sent = assign()
    const launch = await pending.admission(sent)
    const rejection = expect(sent).rejects.toBeInstanceOf(DeliveryUncertain)
    const target = tab('result')
    if (problem === 'different conversation') {
      target.entityId = 'unrelated'
    }
    if (problem === 'different host') {
      target.executionHostId = 'runtime:unrelated'
    }
    if (problem === 'terminal') {
      target.contentType = 'terminal'
    }
    if (problem !== 'missing') {
      publish(target)
    }
    launch.onTabOpenSettled?.(problem === 'missing' ? null : target.id)
    await pending.delivered('result')
    await rejection
    expect(current().linkedIds).toEqual([])
    expect(current().dispatches).toEqual([])
  }
)

it.each(['colleague', 'post', 'area', 'profile', 'active profile', 'switching'] as const)(
  'withdraws admission when the reviewed %s changes during host selection',
  async (change) => {
    const pending = pendingLaunch()
    const sent = assign()
    const launch = await pending.admission(sent)
    if (change === 'colleague') {
      updateArea(current().id, { people: [{ ...author, instructions: 'Changed role' }] })
    }
    if (change === 'post') {
      useAreas.setState({
        channels: { channels: [{ ...channel, threads: [{ ...thread, text: 'Changed post' }] }] }
      })
    }
    if (change === 'area') {
      updateArea(current().id, { instance: 'new' })
    }
    if (change === 'profile') {
      useAreas.setState({ profileId: 'other' })
    }
    if (change === 'switching') {
      useAppStore.setState({ orcaProfileSwitching: true })
    }
    if (change === 'active profile') {
      useAppStore.setState({ activeOrcaProfileId: 'other' })
    }
    const admitted = launch.canOpenAdmitted?.() !== false
    const allowed = launch.hooks.beforeCreate?.() !== false
    pending.reject()
    launch.onTabOpenSettled?.(null)
    await expect(sent).rejects.toBeInstanceOf(SessionProblem)
    expect({ admitted, allowed }).toEqual({ admitted: false, allowed: false })
    expect(current().linkedIds).toEqual([])
    expect(current().dispatches).toEqual([])
  }
)

it('refuses a prompt when ownership changes after host admission but before creation', async () => {
  const pending = pendingLaunch()
  const opened: string[] = []
  const sent = startChat(
    { worktreeId, host: 'local', agent: 'codex', onOpened: (id) => opened.push(id) },
    'Review B'
  )
  const launch = await pending.admission(sent)
  const admitted = launch.canOpenAdmitted?.() !== false
  useAppStore.setState({ repos: [{ ...repo, executionHostId: 'runtime:changed' }] })
  const allowed = launch.hooks.beforeCreate?.() !== false
  pending.reject()
  launch.onTabOpenSettled?.(null)
  await expect(sent).rejects.toBeInstanceOf(SessionProblem)
  expect({ admitted, allowed }).toEqual({ admitted: true, allowed: false })
  expect(opened).toEqual([])
})

it('preserves both same-area assignments when their tabs arrive out of order', async () => {
  const first = pendingLaunch()
  const second = pendingLaunch()
  const sent = Promise.all([assign(author), assign(editor)])
  const [a, b] = await Promise.all([first.admission(sent), second.admission(sent)])
  publish(tab('two'))
  b.onTabOpenSettled?.('two')
  await second.delivered('two')
  await first.delivered('one')
  publish(tab('one'), tab('two'))
  a.onTabOpenSettled?.('one')
  await sent
  expect(current().linkedIds.toSorted()).toEqual(['one', 'two'])
  expect(
    current()
      .dispatches.map((r) => [r.personId, r.sessionId, r.clientMessageId])
      .toSorted()
  ).toEqual([
    ['edit', 'session-two', 'submission-two'],
    ['review', 'session-one', 'submission-one']
  ])
})
