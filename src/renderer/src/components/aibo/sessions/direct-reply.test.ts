// @orca-isolated-worker The area store keeps its profile and recovery queue across store resets.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import * as documents from '../area-persistence'
import {
  checkAreaWrites,
  discardUnsaved,
  loadAreas,
  updateArea,
  useAreas,
  type Area
} from '../area-store'
import { defaultHome } from '../home/home-layout'
import { approvedKnowledge } from '../knowledge/model'
import { defaultRecords } from '../records/model'
import type {
  AgentSessionHistoryPage,
  AgentSessionHistoryResult
} from '../../../../../shared/agent-session/agent-session-wire'
import type {
  AgentJournalRenderItem,
  AgentJournalTurnLifecycle
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { maxReplyLength } from '../../../../../shared/aibo/companion'
import {
  directReplyId,
  DirectReplyUnconfirmed,
  readDirectReply,
  saveDirectReply
} from './direct-reply'
import { SessionProblem } from './session-html'

const history = vi.hoisted(() => vi.fn<() => Promise<AgentSessionHistoryResult>>())
vi.mock('@/runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession: history
}))

const token = '6485762e-2e63-4b6d-b293-d31ccbd044e5'
const request = '후보 파일 세 개를 비교해 줘.'
const user: AgentJournalRenderItem = {
  itemId: 'orca:request',
  revision: 0,
  sequence: 10,
  observedAt: 11,
  turnScope: { kind: 'thread' },
  body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: request }] }
}

const turn: AgentJournalTurnLifecycle = {
  turnId: 'agent-turn',
  userItemId: 'provider-echo',
  state: 'completed',
  outcome: 'success'
}

const record: AgentJournalRenderItem = {
  itemId: 'journal-turn',
  revision: 1,
  sequence: 11,
  observedAt: 12,
  turnScope: { kind: 'thread' },
  body: { kind: 'turn', ...turn }
}

const reply: AgentJournalRenderItem = {
  itemId: 'final',
  revision: 1,
  sequence: 13,
  observedAt: 14,
  turnScope: { kind: 'turn', turnItemId: 'journal-turn' },
  body: {
    kind: 'message',
    role: 'assistant',
    blocks: [{ type: 'text', text: '두 번째 파일을 권합니다.' }]
  }
}

const page: AgentSessionHistoryPage = {
  sessionId: 'session',
  epoch: 'e',
  direction: 'tail',
  items: [user, record, reply],
  submissions: [
    {
      clientMessageId: 'request',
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
  window: {
    oldest: { epoch: 'e', sequence: 10 },
    newest: { epoch: 'e', sequence: 13 },
    nextCursor: { epoch: 'e', sequence: 10 }
  },
  hasOlder: true,
  hasNewer: false,
  working: false,
  queuedMessages: [],
  nextQueuedMessageId: null,
  latestTurn: { itemId: 'journal-turn', observedAt: 12, turn }
}

const repo = { id: 'repo', path: 'fixture', displayName: 'Project', badgeColor: '', addedAt: 0 }
const tree = makeWorktree({
  id: 'repo::fixture',
  repoId: repo.id,
  path: repo.path,
  instanceId: 'one'
})
const tab: Tab = {
  id: 'tab',
  entityId: page.sessionId,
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
const person = { id: 'one', name: '유나', instructions: '비교해 줘', agent: 'codex' } as const
const area: Area = {
  id: '947a3500-fd30-444e-924d-d728deae74c7',
  title: 'Review',
  project: repo.displayName,
  projectId: '["local","repo"]',
  binding: 'local|repo::fixture',
  instance: 'one',
  archived: false,
  layout: defaultHome(),
  records: defaultRecords(),
  draft: 'Unsent request',
  apps: [],
  files: [],
  linkedIds: [tab.id],
  history: [],
  people: [person],
  dispatches: [
    {
      token,
      clientMessageId: 'request',
      personId: person.id,
      sender: person.name,
      agent: person.agent,
      tabId: tab.id,
      sessionId: tab.entityId,
      host: tab.executionHostId,
      worktreeId: tree.id,
      createdAt: tab.createdAt,
      at: 14,
      directLabel: request
    }
  ]
}
const saved = new Map<string, Awaited<ReturnType<typeof documents.readDocuments>>[number]>()
const current = () => useAreas.getState().areas[0]

beforeEach(async () => {
  vi.stubGlobal('BroadcastChannel', undefined)
  vi.stubGlobal('window', {
    api: { orcaProfiles: { list: async () => ({ activeProfileId: 'profile' }) } }
  })
  useAppStore.setState({
    activeView: 'terminal',
    activeOrcaProfileId: 'profile',
    orcaProfileSwitching: false,
    workspaceSessionReady: true,
    activeWorktreeId: tree.id,
    activeWorkspaceKey: 'worktree:repo::fixture',
    activeWorkspaceExecutionHostId: 'local',
    activePendingCreationId: null,
    repos: [repo],
    worktreesByRepo: { repo: [tree] },
    unifiedTabsByWorktree: { [tree.id]: [tab] }
  })
  history.mockReset().mockResolvedValue({ ok: true, page })
  saved.clear()
  saved.set(area.id, { key: area.id, revision: 1, value: area })
  vi.spyOn(documents, 'readDocuments').mockImplementation(async () => [...saved.values()])
  vi.spyOn(documents, 'saveDocument').mockImplementation(async (_profile, key, value, expected) => {
    const revision = documents.nextRevision(saved.get(key), expected)
    saved.set(key, { key, revision, value: structuredClone(value) })
    return revision
  })
  await loadAreas()
})

afterEach(async () => {
  if (!(await checkAreaWrites())) {
    await discardUnsaved()
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAreas.setState(useAreas.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function ref() {
  const area = current()
  return { area, viewer: area, row: area.dispatches[0], profileId: 'profile' }
}
const signal = new AbortController().signal
const edits = { title: '  파일 선택  ', body: '  B 권장  ' }

it('reads only on demand and persists one editable draft with a separate private quote', async () => {
  const source = ref()
  const id = directReplyId(source)
  expect(id).toMatch(/^[0-9a-f]{64}$/)
  expect(id).not.toBe(directReplyId({ ...source, profileId: 'other' }))
  expect(history).not.toHaveBeenCalled()
  const review = await readDirectReply(source, signal)
  expect(review.title).toContain(person.name)
  expect(review.title).not.toContain(request)
  expect(review.citation).not.toContain(request)
  expect(review.quote).toBe('두 번째 파일을 권합니다.')
  expect(review).not.toHaveProperty('body')
  expect(current().records.notes).toEqual([])
  expect(documents.saveDocument).not.toHaveBeenCalled()
  const first = saveDirectReply(source, review, edits, signal)
  await expect(saveDirectReply(source, review, edits, signal)).rejects.toThrow(SessionProblem)
  await expect(first).resolves.toBe(id)
  expect(history).toHaveBeenCalledTimes(2)
  expect(current().records.notes[0].id).toBe(id)
  await loadAreas()
  expect(current().records.notes).toEqual([
    {
      id,
      versions: [],
      draft: {
        title: '파일 선택',
        body: 'B 권장',
        citation: review.citation,
        directReply: {
          request,
          quote: review.quote,
          attribution: review.citation,
          label: review.title
        }
      }
    }
  ])
  expect(approvedKnowledge(current().records.notes)).toEqual([])
  expect(current().draft).toBe(area.draft)
  await expect(saveDirectReply(ref(), review, edits, signal)).rejects.toThrow(SessionProblem)
  expect(documents.saveDocument).toHaveBeenCalledTimes(1)
})

it('rejects incomplete, duplicate and cross-area dispatches before reading the chat', async () => {
  const source = ref()
  const row = source.row
  for (const clientMessageId of [null, undefined]) {
    useAreas.setState({ areas: [{ ...source.area, dispatches: [{ ...row, clientMessageId }] }] })
    await expect(readDirectReply(ref(), signal)).rejects.toThrow(SessionProblem)
  }
  useAreas.setState({
    areas: [
      {
        ...source.area,
        dispatches: [{ ...row, token: '335b6f53-0293-48b0-8e49-ebbdfbf50357' }, row]
      }
    ]
  })
  await expect(readDirectReply(source, signal)).rejects.toThrow(SessionProblem)
  useAreas.setState({
    areas: [
      source.area,
      {
        ...source.area,
        id: 'another',
        linkedIds: [],
        dispatches: [{ ...row, token: 'another', clientMessageId: 'other' }]
      }
    ]
  })
  await expect(readDirectReply(source, signal)).rejects.toThrow(SessionProblem)
  expect(history).not.toHaveBeenCalled()
})

it('requires the exact accepted submission and a completed turn in the original session', async () => {
  for (const patch of [
    { sessionId: 'other' },
    { working: true },
    { submissions: [{ ...page.submissions[0], clientMessageId: 'other' }] },
    { items: [user, record, { ...reply, shortened: true as const }] }
  ]) {
    history.mockResolvedValueOnce({ ok: true, page: { ...page, ...patch } })
    await expect(readDirectReply(ref(), signal)).rejects.toThrow(SessionProblem)
  }
  expect(history).toHaveBeenCalledTimes(4)
  expect(documents.saveDocument).not.toHaveBeenCalled()
})

it('rejects a changed quote, a replay under another epoch, and a new revision with identical prose', async () => {
  const source = ref()
  const review = await readDirectReply(source, signal)
  const changed: AgentJournalRenderItem = {
    ...reply,
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: '세 번째' }] }
  }
  for (const patch of [
    { items: [user, record, changed] },
    { epoch: 'new' },
    { items: [user, record, { ...reply, revision: 2 }] },
    { submissions: [{ ...page.submissions[0], payloadFingerprint: 'new' }] }
  ]) {
    history.mockResolvedValueOnce({ ok: true, page: { ...page, ...patch } })
    await expect(saveDirectReply(source, review, edits, signal)).rejects.toThrow(SessionProblem)
  }
  expect(documents.saveDocument).not.toHaveBeenCalled()
})

it('rejects a transient profile switch and a detached chat during the final history read', async () => {
  const source = ref()
  const review = await readDirectReply(source, signal)
  history.mockImplementationOnce(async () => {
    useAppStore.setState({ activeOrcaProfileId: 'other' })
    useAppStore.setState({ activeOrcaProfileId: 'profile' })
    return { ok: true, page }
  })
  await expect(saveDirectReply(source, review, edits, signal)).rejects.toThrow(SessionProblem)
  history.mockImplementationOnce(async () => {
    useAreas.setState({ areas: [{ ...source.area, linkedIds: [] }] })
    useAreas.setState({ areas: [source.area] })
    return { ok: true, page }
  })
  await expect(saveDirectReply(source, review, edits, signal)).rejects.toThrow(SessionProblem)
  updateArea(area.id, { instance: 'other' })
  await expect(saveDirectReply(source, review, edits, signal)).rejects.toThrow(SessionProblem)
  expect(history).toHaveBeenCalledTimes(3)
  expect(current().records.notes).toEqual([])
})

it('keeps the full reply at the size boundary and rejects invalid edits or oversized replies', async () => {
  const full = '가'.repeat(maxReplyLength)
  function withText(text: string): AgentSessionHistoryPage {
    return {
      ...page,
      items: [
        user,
        record,
        { ...reply, body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }] } }
      ]
    }
  }
  history.mockResolvedValueOnce({ ok: true, page: withText(full) })
  const review = await readDirectReply(ref(), signal)
  expect(review.quote.length).toBe(maxReplyLength)
  const over = '가'.repeat(maxReplyLength + 1)
  for (const invalid of [{ title: ' ' }, { title: 't'.repeat(301) }, { body: over }]) {
    await expect(saveDirectReply(ref(), review, { ...edits, ...invalid }, signal)).rejects.toThrow(
      SessionProblem
    )
  }
  history.mockResolvedValueOnce({ ok: true, page: withText(over) })
  await expect(readDirectReply(ref(), signal)).rejects.toThrow(SessionProblem)
  expect(history).toHaveBeenCalledTimes(2)
  expect(documents.saveDocument).not.toHaveBeenCalled()
})

it('leaves one recoverable draft after a write conflict and never reports a confirmed save', async () => {
  const source = ref()
  const review = await readDirectReply(source, signal)
  saved.set(area.id, { key: area.id, revision: 2, value: area })
  await expect(saveDirectReply(source, review, edits, signal)).rejects.toThrow(
    DirectReplyUnconfirmed
  )
  expect(useAreas.getState().conflict).toBe(true)
  await expect(saveDirectReply(source, review, edits, signal)).rejects.toThrow(SessionProblem)
  expect(current().records.notes.map((n) => n.id)).toEqual([review.noteId])
  expect(documents.saveDocument).toHaveBeenCalledTimes(1)
})

it('can retain just the evidence without putting the reply in the editable summary', async () => {
  const source = ref()
  const review = await readDirectReply(source, signal)
  await saveDirectReply(source, review, { title: review.title, body: '' }, signal)
  await loadAreas()
  const saved = current().records.notes[0]
  expect(saved.versions).toEqual([])
  expect(saved.draft?.body).toBe('')
  expect(saved.draft?.directReply?.quote).toBe(review.quote)
  expect(saved.draft?.directReply?.attribution).toBe(review.citation)
})
