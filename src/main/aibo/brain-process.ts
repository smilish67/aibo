import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { aborted } from 'node:util'
import { InitializeResponseSchema } from '../acp/generated/acp-protocol.generated'
import { AcpRpcError } from '../acp/transport/acp-errors'
import { AcpJsonRpcPeer, type AcpPeerHandlers } from '../acp/transport/acp-json-rpc-peer'
import {
  spawnManagedProviderProbe,
  type ManagedProviderProbe
} from '../provider-process/managed-provider-process'
import { rootOnlyProviderClosePolicy } from '../provider-process/provider-process-close'
import { detachProviderStreamErrorHandler } from '../provider-process/provider-stdio-error-boundary'
import { getSystem32Dir } from '../windows/windows-command-paths'
import { WindowsKillOnCloseJob } from '../windows/windows-kill-on-close-job'
import { verifyBrainExecutable, type BrainExecutable } from './brain-executable'

function brainEnv(cwd: string): Record<string, string> {
  // Node can forward coverage output to a child even with an explicit environment.
  const base = { HOME: cwd, TMPDIR: cwd, NODE_V8_COVERAGE: '' }
  if (process.platform === 'win32') {
    const system32 = getSystem32Dir()
    return {
      ...base,
      SystemRoot: dirname(system32),
      PATH: system32,
      USERPROFILE: cwd,
      APPDATA: cwd,
      LOCALAPPDATA: cwd,
      TEMP: cwd,
      TMP: cwd
    }
  }
  return {
    ...base,
    PATH: '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin',
    XDG_CONFIG_HOME: cwd,
    XDG_DATA_HOME: cwd,
    XDG_STATE_HOME: cwd,
    XDG_CACHE_HOME: cwd
  }
}

type BrainOperation<T> = {
  kind: 'probe' | 'prompt'
  onNotification?: AcpPeerHandlers['onNotification']
  run: (peer: AcpJsonRpcPeer, cwd: string, signal: AbortSignal) => Promise<T> | T
}

async function connected<T>(
  { child }: ManagedProviderProbe,
  cwd: string,
  signal: AbortSignal,
  operation: BrainOperation<T>
): Promise<T> {
  const disconnected = new AbortController()
  const active = AbortSignal.any([signal, disconnected.signal])
  const prompt = operation.kind === 'prompt'
  const peer: AcpJsonRpcPeer = new AcpJsonRpcPeer(
    child.stdout,
    child.stdin,
    {
      onRequest(method) {
        if (prompt && method === 'session/request_permission') {
          return { outcome: { outcome: 'cancelled' } }
        }
        throw new AcpRpcError(-32601, 'Method not found')
      },
      onNotification: operation.onNotification,
      onDiagnostic: () => peer.close(),
      onClose: () => disconnected.abort()
    },
    {
      maxLineBytes: prompt ? 1024 * 1024 : 64 * 1024,
      maxQueuedWriteBytes: prompt ? 1024 * 1024 + 8192 : 8192,
      maxIncomingRequests: 4,
      maxPendingRequests: 1,
      requestTimeoutMs: 8000
    }
  )
  const stop = (): void => peer.close()
  let budget = 8 * 1024 * 1024
  const count = (chunk: string | Buffer): void => {
    budget -= Buffer.byteLength(chunk)
    if (budget < 0) {
      stop()
    }
  }
  child.on('error', stop)
  child.stderr.on('error', stop)
  child.stdout.prependListener('data', count)
  child.stderr.prependListener('data', count)
  signal.addEventListener('abort', stop, { once: true })
  try {
    active.throwIfAborted()
    const reply = await peer.request('initialize', { protocolVersion: 1, clientCapabilities: {} })
    const parsed = InitializeResponseSchema.safeParse(reply)
    if (!parsed.success || parsed.data.protocolVersion !== 1) {
      throw new Error('brain_incompatible')
    }
    active.throwIfAborted()
    return await operation.run(peer, cwd, active)
  } finally {
    signal.removeEventListener('abort', stop)
    child.off('error', stop)
    child.stdout.off('data', count)
    child.stderr.off('data', count)
    detachProviderStreamErrorHandler(child.stderr, stop)
    peer.close()
    child.stdout.resume()
  }
}

async function retire(managed: ManagedProviderProbe, jobStopped: boolean): Promise<void> {
  try {
    if (!jobStopped && managed.rootVerdict !== 'exited') {
      await managed.terminateTree()
    }
    const ended = await managed.close(undefined, { grace: 'brief' })
    if (
      !jobStopped ||
      managed.processless ||
      ended.root !== 'exited' ||
      (ended.tree !== null && ended.tree !== 'exited') ||
      (managed.supervised && managed.child.groupVerdict !== 'exited')
    ) {
      throw new Error('brain_cleanup_unconfirmed')
    }
  } finally {
    managed.detachStderr?.()
    if (managed.rootVerdict !== 'exited') {
      await managed.terminateTree()
    }
  }
}

async function launch<T>(
  executable: BrainExecutable,
  cwd: string,
  signal: AbortSignal,
  operation: BrainOperation<T>
): Promise<T> {
  signal.throwIfAborted()
  const verified = await Promise.race([
    verifyBrainExecutable(executable.path, executable),
    aborted(signal, executable)
  ])
  signal.throwIfAborted()
  if (!verified) {
    throw new Error('brain_executable_unavailable')
  }
  const job = process.platform === 'win32' ? WindowsKillOnCloseJob.create() : null
  if (process.platform === 'win32' && !job) {
    throw new Error('brain_job_unavailable')
  }
  let managed: ManagedProviderProbe | undefined
  try {
    managed = spawnManagedProviderProbe(
      { command: verified.path, args: [], cwd, env: brainEnv(cwd) },
      {
        site: `aibo-brain-${operation.kind}`,
        allowHost: false,
        inheritedEnv: {},
        lifetime: 'one-shot',
        policy: (supervised) => ({
          ...rootOnlyProviderClosePolicy(supervised),
          signalSupervisorOnClose: true
        }),
        onStderrLine: () => true,
        stderrLineMaxChars: 256,
        ...(job ? { spawnImpl: job.spawn } : {})
      }
    )
    if (job?.unassigned) {
      throw new Error('brain_job_unassigned')
    }
    return await connected(managed, cwd, signal, operation)
  } finally {
    const jobStopped = job ? job.terminate() && !job.unassigned : true
    if (managed) {
      await retire(managed, jobStopped)
    }
  }
}

export async function withBrainProcess<T>(
  executable: BrainExecutable,
  signal: AbortSignal,
  operation: BrainOperation<T>
): Promise<T> {
  signal.throwIfAborted()
  const temp = tmpdir()
  if (!isAbsolute(temp)) {
    throw new Error('brain_temp_unavailable')
  }
  const timeoutMs = operation.kind === 'probe' ? 10_000 : 150_000
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  const cwd = await mkdtemp(join(temp, `aibo-brain-${operation.kind}-`))
  let result: T
  try {
    result = await launch(executable, cwd, deadline, operation)
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
  }
  signal.throwIfAborted()
  return result
}
