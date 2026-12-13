import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { AcpScriptedAgent, deferred } from '../acp/process/testing/acp-scripted-agent.test-support'
import { probeBrain } from './brain-probe'

const { spawn, verify } = vi.hoisted(() => ({ spawn: vi.fn(), verify: vi.fn() }))
vi.mock('../provider-process/managed-provider-process', () => ({
  spawnManagedProviderProbe: spawn
}))
vi.mock('./brain-executable', () => ({ verifyBrainExecutable: verify }))
vi.mock('../windows/windows-kill-on-close-job', () => ({
  WindowsKillOnCloseJob: { create: () => ({ terminate: () => true }) }
}))

const approved = { path: '/approved/a brain', identity: 'a'.repeat(64), sha256: 'b'.repeat(64) }
const valid = { protocolVersion: 1, agentCapabilities: {}, authMethods: [] }

function fixture() {
  const agent = new AcpScriptedAgent()
  const controller = new AbortController()
  const child = Object.assign(new EventEmitter(), {
    stdin: agent.stdin,
    stdout: agent.stdout,
    stderr: new PassThrough()
  })
  const close = vi.fn().mockResolvedValue({ root: 'exited', tree: null })
  verify.mockResolvedValue(approved)
  spawn.mockReturnValue({ child, rootVerdict: 'exited', close })
  onTestFinished(() => {
    controller.abort()
    child.stderr.end()
    agent.close()
  })
  return { agent, controller, close, run: () => probeBrain(approved, controller.signal) }
}

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it('checks the approved file again and runs only initialize in a disposable home', async () => {
  const { agent, close, run } = fixture()
  agent.on('initialize', (frame) => agent.reply(frame, valid))
  expect(await run()).toBe(true)
  expect(verify).toHaveBeenCalledWith(approved.path, approved)
  expect(spawn).toHaveBeenCalledOnce()
  const [{ command, args, env, cwd }, options] = spawn.mock.calls[0]
  expect(command).toBe(approved.path)
  expect(args).toEqual([])
  expect(options).toMatchObject({ allowHost: false, lifetime: 'one-shot' })
  expect(options.inheritedEnv).toEqual({})
  expect(env.HOME).toBe(cwd)
  expect(env.TMPDIR).toBe(cwd)
  expect(env.NODE_OPTIONS).toBeUndefined()
  expect(env.OPENAI_API_KEY).toBeUndefined()
  expect(agent.frames).toEqual([
    {
      jsonrpc: '2.0',
      id: expect.any(Number),
      method: 'initialize',
      params: { protocolVersion: 1, clientCapabilities: {} }
    }
  ])
  expect(close).toHaveBeenCalledOnce()
  expect(existsSync(cwd)).toBe(false)
})

it('refuses inbound requests without reflecting their contents or starting a session', async () => {
  const { agent, run } = fixture()
  agent.on('initialize', (frame) => {
    void agent.request('q', 'fs/read_text_file', { path: 'private' }).then(() => {
      agent.reply(frame, valid)
    })
  })
  expect(await run()).toBe(true)
  expect(agent.frames.slice(1)).toEqual([
    { jsonrpc: '2.0', id: 'q', error: { code: -32601, message: 'Method not found' } }
  ])
})

it.each([
  {},
  { protocolVersion: 2 },
  { ...valid, agentCapabilities: [] },
  { ...valid, agentInfo: {} }
])('rejects an incompatible or malformed initialize result %j', async (result) => {
  const { agent, close, run } = fixture()
  agent.on('initialize', (frame) => agent.reply(frame, result))
  expect(await run()).toBe(false)
  expect(close).toHaveBeenCalledOnce()
})

it('never launches a replaced executable or an already cancelled probe', async () => {
  const { run, controller } = fixture()
  verify.mockRejectedValueOnce(new Error('changed'))
  expect(await run()).toBe(false)
  controller.abort()
  expect(await run()).toBe(false)
  expect(verify).toHaveBeenCalledOnce()
  expect(spawn).not.toHaveBeenCalled()
})

it('cannot launch after verification outlives cancellation', async () => {
  const { run, controller } = fixture()
  const pending = deferred<typeof approved>()
  verify.mockImplementationOnce(() => {
    controller.abort()
    return pending.promise
  })
  expect(await run()).toBe(false)
  pending.resolve(approved)
  await pending.promise
  expect(spawn).not.toHaveBeenCalled()
})

it('fails registration when the process tree cannot be confirmed gone', async () => {
  const { agent, close, run } = fixture()
  agent.on('initialize', (frame) => agent.reply(frame, valid))
  close.mockResolvedValue({ root: 'exited', tree: 'unverifiable' })
  expect(await run()).toBe(false)
})

it.each(['abort', 'timeout'])(
  'reaps a stalled probe on %s without sending a cancel',
  async (mode) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { agent, controller, close, run } = fixture()
    const started = deferred<void>()
    agent.on('initialize', () => started.resolve())
    const result = run()
    await started.promise
    if (mode === 'abort') {
      controller.abort()
    } else {
      await vi.advanceTimersByTimeAsync(8001)
    }
    expect(await result).toBe(false)
    expect(agent.frames.map((frame) => frame.method)).toEqual(['initialize'])
    expect(close).toHaveBeenCalledOnce()
    expect(existsSync(spawn.mock.calls[0][0].cwd)).toBe(false)
  }
)
