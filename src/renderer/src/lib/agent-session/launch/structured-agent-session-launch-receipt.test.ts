// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  cleanupCreateMessageFixture,
  createParams,
  created,
  deferred,
  mocks,
  resetCreateMessageFixture,
  submission
} from './structured-agent-session-launch-create-message.test-fixture'
import { SendParams } from '../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { startStructuredAgentLaunch } from './structured-agent-session-launch'
import { sendMessageToAgent } from '../messaging/agent-message-send'

let restore: (() => void) | undefined
beforeEach(() => {
  restore = resetCreateMessageFixture()
})
afterEach(() => cleanupCreateMessageFixture(restore))

function launch(prompt: string) {
  return startStructuredAgentLaunch('workspace-1', 'codex', {
    requestId: 'one-request',
    executionHostId: 'local',
    promptKeptByCaller: true,
    promptDelivery: 'submit-after-ready',
    prompt
  })
}

it('only returns the opening submission ID to callers of the original prompt', async () => {
  const host = deferred<unknown>()
  mocks.call.mockReturnValue(host.promise)
  const first = launch('first')
  const replay = launch('first')
  const changed = launch('another prompt')
  await vi.waitFor(() => expect(createParams().firstMessage).toBeDefined())
  const id = createParams().firstMessage?.clientMessageId
  host.resolve(created())
  await Promise.all([first.launchResult, replay.launchResult, changed.launchResult])
  expect((await first.promptDeliveryResult)?.clientMessageId).toBe(id)
  expect((await replay.promptDeliveryResult)?.clientMessageId).toBe(id)
  expect((await changed.promptDeliveryResult)?.clientMessageId).toBeUndefined()
})

it('keeps a deferred opening send and subsequent submissions distinct from queued cards', async () => {
  const ids: string[] = []
  mocks.supports.mockResolvedValue(false)
  mocks.call.mockImplementation(async (_target, method, params) => {
    if (method === 'agentSession.create') {
      return created()
    }
    const send = SendParams.parse(params)
    const clientMessageId = send.envelope.clientOperationId
    ids.push(clientMessageId)
    return {
      ok: true,
      value:
        ids.length < 3
          ? { clientMessageId, submission: submission(clientMessageId) }
          : {
              clientMessageId,
              queued: { messageId: clientMessageId, position: 0, state: 'waiting' }
            }
    }
  })
  const first = launch('first')
  await first.launchResult
  const opening = await first.promptDeliveryResult
  expect(opening?.clientMessageId).toBeTruthy()
  expect(opening?.clientMessageId).toBe(ids[0])

  mocks.tabs.push({
    id: 'tab',
    entityId: first.sessionId,
    groupId: 'group',
    worktreeId: 'workspace-1',
    executionHostId: 'local',
    contentType: 'agent-session',
    agentSessionAgent: 'codex',
    label: 'Chat',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  })
  const next = (prompt: string) =>
    sendMessageToAgent({
      worktreeId: 'workspace-1',
      target: { kind: 'structured-session', sessionId: first.sessionId },
      prompt
    })
  const reply = await next('second')
  expect(reply.clientMessageId).toBeTruthy()
  expect(reply.clientMessageId).toBe(ids[1])
  expect(reply.clientMessageId).not.toBe(opening?.clientMessageId)
  expect(await next('queued')).toEqual({ status: 'sent' })
})
