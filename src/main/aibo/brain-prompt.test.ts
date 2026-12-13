import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { expect, it, onTestFinished, vi } from 'vitest'
import { AcpScriptedAgent, deferred } from '../acp/process/testing/acp-scripted-agent.test-support'
import type { BrainExecutable } from './brain-executable'
import { BrainDeliveryUncertain, promptBrain } from './brain-prompt'

const spawn = vi.hoisted(() => vi.fn())
vi.mock('../provider-process/managed-provider-process', () => ({
  spawnManagedProviderProbe: spawn
}))
vi.mock('../windows/windows-kill-on-close-job', () => ({
  WindowsKillOnCloseJob: { create: () => ({ terminate: () => true }) }
}))
vi.mock('./brain-executable', () => ({
  verifyBrainExecutable: async (_path: string, approved: BrainExecutable) => approved
}))

const executable = { path: '/approved', sha256: 'a'.repeat(64), identity: 'b'.repeat(64) }

function turn(sessionId = 'new-session') {
  const agent = new AcpScriptedAgent()
  const controller = new AbortController()
  const child = Object.assign(new EventEmitter(), {
    stdin: agent.stdin,
    stdout: agent.stdout,
    stderr: new PassThrough()
  })
  let home = ''
  spawn.mockImplementationOnce(({ cwd }: { cwd: string }) => {
    home = cwd
    return {
      child,
      rootVerdict: 'exited',
      close: async () => {
        agent.close()
        return { root: 'exited', tree: null }
      }
    }
  })
  onTestFinished(() => {
    controller.abort()
    child.stderr.end()
    agent.close()
    spawn.mockReset()
  })
  const send = (text: string, id = sessionId, kind = 'agent_message_chunk') =>
    agent.notify('session/update', {
      sessionId: id,
      update: { sessionUpdate: kind, content: { type: 'text', text } }
    })
  agent.on('initialize', (frame) => agent.reply(frame, { protocolVersion: 1 }))
  agent.on('session/new', (frame) => {
    agent.reply(frame, { sessionId })
    send('before the prompt')
  })
  return {
    agent,
    controller,
    send,
    home: () => home,
    run: (authorize = async () => true) =>
      promptBrain(executable, '검토한 본문', controller.signal, authorize)
  }
}

it('confines the prompt and the returned text to the new session and its active turn', async () => {
  const { agent, send, home, run } = turn()
  agent.on('session/prompt', (frame) => {
    send('첫 ')
    send('other session', 'another')
    send('private reasoning', 'new-session', 'agent_thought_chunk')
    send('echo', 'new-session', 'user_message_chunk')
    agent.notify('session/update', {
      sessionId: 'new-session',
      _meta: { isReplay: true },
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'old' } }
    })
    send('답변')
    agent.reply(frame, { stopReason: 'end_turn' })
    send('after the result')
  })
  expect(await run()).toBe('첫 답변')
  expect(agent.frames).toEqual([
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: 1, clientCapabilities: {} }
    },
    { jsonrpc: '2.0', id: 2, method: 'session/new', params: { cwd: home(), mcpServers: [] } },
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'session/prompt',
      params: { sessionId: 'new-session', prompt: [{ type: 'text', text: '검토한 본문' }] }
    }
  ])
  expect(existsSync(home())).toBe(false)
})

it('denies permission and terminal requests without disclosing parameters', async () => {
  const { agent, run, send } = turn()
  agent.on('session/prompt', (frame) => {
    void Promise.all([
      agent.request('a', 'session/request_permission', { options: [{ optionId: 'grant' }] }),
      agent.request('b', 'terminal/create', { command: 'private' })
    ]).then(() => {
      send('거절됨')
      agent.reply(frame, { stopReason: 'end_turn' })
    })
  })
  expect(await run()).toBe('거절됨')
  expect(agent.frames.slice(3).sort((a, b) => String(a.id).localeCompare(String(b.id)))).toEqual([
    { jsonrpc: '2.0', id: 'a', result: { outcome: { outcome: 'cancelled' } } },
    { jsonrpc: '2.0', id: 'b', error: { code: -32601, message: 'Method not found' } }
  ])
})

it.each([
  { decisions: [false], methods: ['initialize'] },
  { decisions: [true, false], methods: ['initialize', 'session/new'] }
])(
  'withholds the next request when authorization changes after $methods',
  async ({ decisions, methods }) => {
    const { agent, run } = turn()
    await expect(run(async () => decisions.shift() ?? false)).rejects.toThrow('brain_not_sent')
    expect(agent.frames.map((frame) => frame.method)).toEqual(methods)
  }
)

it('cannot resume a cancelled send when late authorization succeeds', async () => {
  const { controller, agent, run } = turn()
  const pending = deferred<boolean>()
  const result = run(async () => {
    if (agent.frames.at(-1)?.method === 'session/new') {
      controller.abort()
      return pending.promise
    }
    return true
  })
  await expect(result).rejects.toThrow('brain_not_sent')
  pending.resolve(true)
  await pending.promise
  expect(agent.frames.map((frame) => frame.method)).toEqual(['initialize', 'session/new'])
})

it('never reflects an invalid session ID into a prompt', async () => {
  const { agent, run } = turn('id\nsecond-line')
  await expect(run()).rejects.toThrow('brain_not_sent')
  expect(agent.frames.map((frame) => frame.method)).toEqual(['initialize', 'session/new'])
})

it('treats an abort after sending as uncertain and discards partial output', async () => {
  const { controller, agent, run, send, home } = turn()
  agent.on('session/prompt', () => {
    send('partial answer')
    controller.abort()
  })
  await expect(run()).rejects.toBeInstanceOf(BrainDeliveryUncertain)
  expect(existsSync(home())).toBe(false)
})

it('does not publish partial text when the agent refuses a turn', async () => {
  const { agent, send, run } = turn()
  agent.on('session/prompt', (frame) => {
    send('private partial text')
    agent.reply(frame, { stopReason: 'refusal' })
  })
  await expect(run()).rejects.toBeInstanceOf(BrainDeliveryUncertain)
})

it('does not publish an oversized answer split across valid frames', async () => {
  const { agent, run, send } = turn()
  agent.on('session/prompt', (frame) => {
    send('가'.repeat(100_000))
    send('나'.repeat(100_000))
    agent.reply(frame, { stopReason: 'end_turn' })
  })
  await expect(run()).rejects.toBeInstanceOf(BrainDeliveryUncertain)
})
