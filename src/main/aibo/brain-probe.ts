import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { aborted } from 'node:util'
import { InitializeResponseSchema } from '../acp/generated/acp-protocol.generated'
import { AcpRpcError } from '../acp/transport/acp-errors'
import { AcpJsonRpcPeer } from '../acp/transport/acp-json-rpc-peer'
import {
  spawnManagedProviderProbe,
  type ManagedProviderProbe
} from '../provider-process/managed-provider-process'
import { rootOnlyProviderClosePolicy } from '../provider-process/provider-process-close'
import { detachProviderStreamErrorHandler } from '../provider-process/provider-stdio-error-boundary'
import { getSystem32Dir } from '../windows/windows-command-paths'
import { WindowsKillOnCloseJob } from '../windows/windows-kill-on-close-job'
import { verifyBrainExecutable, type BrainExecutable } from './brain-executable'

function probeEnv(cwd: string): Record<string, string> {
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

async function initialize({ child }: ManagedProviderProbe, signal: AbortSignal): Promise<boolean> {
  const peer: AcpJsonRpcPeer = new AcpJsonRpcPeer(
    child.stdout,
    child.stdin,
    {
      onRequest() {
        throw new AcpRpcError(-32601, 'Method not found')
      },
      onDiagnostic: () => peer.close()
    },
    {
      maxLineBytes: 64 * 1024,
      maxQueuedWriteBytes: 8192,
      maxIncomingRequests: 4,
      maxPendingRequests: 1,
      requestTimeoutMs: 8000
    }
  )
  const stop = (): void => peer.close()
  child.on('error', stop)
  child.stderr.on('error', stop)
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    const reply = await peer.request('initialize', { protocolVersion: 1, clientCapabilities: {} })
    const parsed = InitializeResponseSchema.safeParse(reply)
    return parsed.success && parsed.data.protocolVersion === 1
  } finally {
    signal.removeEventListener('abort', stop)
    child.off('error', stop)
    detachProviderStreamErrorHandler(child.stderr, stop)
    peer.close()
    child.stdout.resume()
  }
}

async function check(
  executable: BrainExecutable,
  cwd: string,
  signal: AbortSignal
): Promise<boolean> {
  signal.throwIfAborted()
  const verified = await Promise.race([
    verifyBrainExecutable(executable.path, executable),
    aborted(signal, executable)
  ])
  if (!verified || signal.aborted) {
    return false
  }
  const job = process.platform === 'win32' ? WindowsKillOnCloseJob.create() : null
  if (process.platform === 'win32' && !job) {
    return false
  }
  let managed: ManagedProviderProbe | undefined
  let compatible = false
  try {
    managed = spawnManagedProviderProbe(
      { command: verified.path, args: [], cwd, env: probeEnv(cwd) },
      {
        site: 'aibo-brain-probe',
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
    if (!job?.unassigned) {
      compatible = await initialize(managed, signal)
    }
  } finally {
    const jobStopped = job?.terminate() ?? true
    if (managed) {
      try {
        if ((job?.unassigned || !jobStopped) && managed.rootVerdict !== 'exited') {
          await managed.terminateTree()
        }
        const ended = await managed.close(undefined, { grace: 'brief' })
        compatible &&= jobStopped && !managed.processless && ended.root === 'exited'
        compatible &&= ended.tree === null || ended.tree === 'exited'
        compatible &&= !managed.supervised || managed.child.groupVerdict === 'exited'
      } finally {
        managed.detachStderr?.()
        if (managed.rootVerdict !== 'exited') {
          await managed.terminateTree()
        }
      }
    }
  }
  return compatible
}

/** Main calls this only after the user approves executing this exact file for registration. */
export async function probeBrain(
  executable: BrainExecutable,
  signal: AbortSignal
): Promise<boolean> {
  try {
    const temp = tmpdir()
    if (signal.aborted || !isAbsolute(temp)) {
      return false
    }
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
    const cwd = await mkdtemp(join(temp, 'aibo-brain-probe-'))
    let compatible: boolean
    try {
      compatible = await check(executable, cwd, deadline)
    } finally {
      await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
    }
    return compatible && !signal.aborted
  } catch {
    return false
  }
}
