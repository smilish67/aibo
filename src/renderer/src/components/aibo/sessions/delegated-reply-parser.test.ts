import { expect, it } from 'vitest'
import type { AgentSessionHistoryPage } from '../../../../../shared/agent-session/agent-session-wire'
import type {
  AgentJournalRenderItem,
  AgentJournalTurnLifecycle
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { delegatedReplyText } from './delegated-reply-parser'
import { SessionProblem } from './session-html'

const token = '6485762e-2e63-4b6d-b293-d31ccbd044e5'
const request = `후보 파일 세 개를 비교해 줘.\n[[aibo:${token}]]`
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

function reject(patch: Partial<AgentSessionHistoryPage>): void {
  expect(() => delegatedReplyText({ ...page, ...patch }, token)).toThrow(SessionProblem)
}

it('binds the accepted provider echo or its journal alias to the last root reply only', () => {
  const progress: AgentJournalRenderItem = {
    ...reply,
    itemId: 'progress',
    sequence: 12,
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: '작업 중' }] }
  }
  const child = { ...progress, agentId: 'worker', itemId: 'child', sequence: 14 }
  expect(
    delegatedReplyText({ ...page, items: [user, record, progress, reply, child] }, token)
  ).toBe('두 번째 파일을 권합니다.')
  const direct = { ...turn, userItemId: user.itemId }
  expect(
    delegatedReplyText(
      {
        ...page,
        latestTurn: { itemId: 'journal-turn', observedAt: 12, turn: direct },
        items: [user, { ...record, body: { kind: 'turn', ...direct } }, reply]
      },
      token
    )
  ).toBe('두 번째 파일을 권합니다.')
})

it('refuses a marker in an answer, a prior request, a duplicate dispatch, or an unproved provider alias', () => {
  const other: AgentJournalRenderItem = {
    ...user,
    body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: '다른 요청' }] }
  }
  const echo: AgentJournalRenderItem = {
    ...reply,
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: request }] }
  }
  reject({ items: [other, record, echo] })
  reject({
    items: [
      {
        ...user,
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: `${request} 는 이전 요청입니다.` }]
        }
      },
      record,
      reply
    ]
  })
  reject({ items: [user, record, reply, { ...other, itemId: 'more', sequence: 14 }] })
  reject({ items: [{ ...user, itemId: 'earlier', sequence: 1 }, user, record, reply] })
  reject({ items: [{ ...user, agentId: 'worker' }, record, reply] })
  reject({ submissions: [] })
  reject({ submissions: page.submissions.map((send) => ({ ...send, providerItemId: 'other' })) })
  reject({
    submissions: page.submissions.map((send) => ({
      ...send,
      answeredInTurn: { turnItemId: record.itemId, via: 'steer' }
    }))
  })
  expect(() => delegatedReplyText(page, `${token.slice(0, -1)}6`)).toThrow(SessionProblem)
})

it('refuses a stale, pending, failed, shortened, interrupted or ambiguously attributed answer', () => {
  reject({ hasNewer: true })
  reject({ items: [record, user, reply] })
  reject({ working: true })
  reject({ queuedMessages: undefined })
  reject({ nextQueuedMessageId: 'queued' })
  reject({ latestTurn: null })
  reject({
    latestTurn: { itemId: record.itemId, observedAt: 12, turn: { ...turn, outcome: undefined } }
  })
  reject({ items: [{ ...user, shortened: true }, record, reply] })
  reject({ items: [user, record, { ...reply, shortened: true }] })
  reject({ items: [user, record, { ...reply, agentId: '' }] })
  reject({ items: [user, record, { ...reply, turnScope: { kind: 'unknown' } }] })
  reject({
    items: [user, record, { ...reply, turnScope: { kind: 'turn', turnItemId: 'different' } }]
  })
  reject({
    items: [
      user,
      record,
      {
        ...reply,
        body: {
          kind: 'message',
          role: 'assistant',
          state: 'running',
          blocks: [{ type: 'text', text: '작업 중' }]
        }
      }
    ]
  })
})

it('requires the exact native send receipt for unmarked prompts and never downgrades to a pasted marker', () => {
  const plain: AgentJournalRenderItem = {
    ...user,
    body: {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: '후보 파일 세 개를 비교해 줘.' }]
    }
  }
  const clean = { ...page, items: [plain, record, reply] }
  expect(delegatedReplyText(clean, token, 'request')).toBe('두 번째 파일을 권합니다.')
  expect(() => delegatedReplyText(clean, token, 'other')).toThrow(SessionProblem)
  expect(() => delegatedReplyText(clean, token)).toThrow(SessionProblem)
  expect(() => delegatedReplyText(page, token, null)).toThrow(SessionProblem)
  expect(() => delegatedReplyText(page, token, 'other')).toThrow(SessionProblem)
})
