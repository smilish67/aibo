import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AcpProfile, ModelMessage } from '../../shared/providers'
import { AcpAgentError, AcpRequestTimeoutError, AcpRpcError } from '../acp/transport/acp-errors'
import { AcpJsonRpcPeer } from '../acp/transport/acp-json-rpc-peer'
import { afterProviderOutputDrains } from '../provider-process/provider-exit-output-drain'
import { cliEnvironment, launchSpec, type CliTarget } from './cli'
import { active, cancelled, ProviderFault, record, type Reply } from './reply'

export interface AcpConnection {
  kind: 'acp'
  cli: AcpProfile
  target: CliTarget
}

const startup = 25_000

function asPrompt(messages: ModelMessage[]): string {
  // A prompt beginning with "/" is a command to some clients. Keep all user input in data.
  return [
    '아이보의 텍스트 응답만 작성한다. CLI 자체의 파일, 명령, 웹, MCP 도구는 사용하지 않는다.',
    '아래 JSON은 오래된 순서의 대화다. system 지시를 따르고 마지막 요청에 답한다.',
    JSON.stringify(messages)
  ].join('\n')
}

function processFinished(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null || !child.pid
}

async function terminate(child: ChildProcess): Promise<void> {
  if (processFinished(child)) return
  const pid = child.pid!
  if (process.platform === 'win32' && process.env.SystemRoot) {
    // Adapters can spawn a second process. Keep the parent alive until the tree is addressed.
    const taskkill = join(process.env.SystemRoot, 'System32', 'taskkill.exe')
    await new Promise<void>((done) => {
      const killer = spawn(taskkill, ['/pid', String(pid), '/t', '/f'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
        timeout: 1500
      })
      killer.once('error', () => done())
      killer.once('exit', () => done())
    }).catch(() => {})
  } else if (process.platform !== 'win32') {
    // We spawned the leader in its own process group.
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* leader may already have exited */
    }
  }
  if (!processFinished(child)) child.kill('SIGKILL')
}

function protocolFailure(error: unknown): ProviderFault {
  if (error instanceof ProviderFault) return error
  if (error instanceof AcpRequestTimeoutError) {
    return new ProviderFault(
      'CLI가 제시간에 응답하지 않았어요. 터미널에서 로그인과 ACP 지원 여부를 확인해 주세요.'
    )
  }
  if (error instanceof AcpAgentError) {
    return new ProviderFault(
      error.code === -32000
        ? '선택한 CLI에 먼저 로그인해 주세요. 아이보에서는 로그인 정보를 입력받지 않아요.'
        : 'CLI가 요청을 거부했어요. 인증 상태와 CLI의 사용 한도를 확인해 주세요.'
    )
  }
  return new ProviderFault(
    'CLI 연결이 끊겼어요. 선택한 실행 파일과 로그인, ACP 지원 버전을 확인해 주세요.'
  )
}

/** One process and one empty working directory per turn. The app owns history and never asks for a replay. */
export async function acp(
  connection: AcpConnection,
  signal: AbortSignal,
  turn?: { messages: ModelMessage[]; reply: Reply }
): Promise<void> {
  const spec = await launchSpec(connection.cli, connection.target)
  active(signal)
  const cwd = await mkdtemp(join(tmpdir(), 'aibo-acp-'))
  try {
    active(signal)
    const child = spawn(spec.command, spec.args, {
      cwd,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'ignore'],
      env: cliEnvironment()
    })
    let sessionId: string | undefined
    let prompting = false
    let cancellation: Promise<void> | undefined
    let finishCancellation: (() => void) | undefined
    let failure: unknown
    const peer = new AcpJsonRpcPeer(
      child.stdout,
      child.stdin,
      {
        onRequest(method) {
          if (method === 'session/request_permission') return { outcome: { outcome: 'cancelled' } }
          throw new AcpRpcError(-32601, 'Unsupported client capability')
        },
        onNotification(method, params) {
          if (!turn || method !== 'session/update' || !prompting || signal.aborted || failure)
            return
          const event = record(params)
          const update = record(event.update)
          if (
            event.sessionId !== sessionId ||
            update.sessionUpdate !== 'agent_message_chunk' ||
            record(event._meta).isReplay ||
            record(update._meta).isReplay
          )
            return
          const content = record(update.content)
          if (content.type === 'text' && typeof content.text === 'string') {
            try {
              turn.reply.append(content.text)
            } catch (error) {
              if (signal.aborted) return
              failure = error
              peer.close()
            }
          }
        },
        onOtherLine(_line, cut) {
          if (cut) {
            failure = new ProviderFault('CLI 응답 한 줄이 너무 길어 중단했어요.')
            peer.close()
          }
        }
      },
      {
        maxLineBytes: 4 * 1024 * 1024,
        maxPendingRequests: 4,
        maxIncomingRequests: 16,
        maxQueuedWriteBytes: 5 * 1024 * 1024,
        requestTimeoutMs: startup
      }
    )
    child.once('error', () => peer.close())
    child.once('exit', () => afterProviderOutputDrains(child.stdout, () => peer.close(), child))
    const abort = () => {
      if (prompting && sessionId && !peer.closed) {
        // A write callback only confirms buffering. Give the agent a bounded chance to end its turn.
        cancellation = new Promise<void>((done) => {
          const limit = setTimeout(done, 250)
          limit.unref()
          finishCancellation = () => {
            clearTimeout(limit)
            done()
          }
        }).finally(() => peer.close(cancelled()))
        void peer.notify('session/cancel', { sessionId }).catch(() => finishCancellation?.())
      } else {
        peer.close(cancelled())
      }
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      active(signal)
      const hello = record(
        await peer.request('initialize', {
          protocolVersion: 1,
          clientInfo: { name: 'aibo', version: '1' },
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
        })
      )
      if (hello.protocolVersion !== 1)
        throw new ProviderFault('이 CLI는 ACP 버전 1을 지원하지 않아요.')
      active(signal)
      // A connection check ends at the handshake. No sign-in, session, prompt, or billable probe.
      if (!turn) return
      const session = record(await peer.request('session/new', { cwd, mcpServers: [] }))
      if (
        typeof session.sessionId !== 'string' ||
        !session.sessionId ||
        session.sessionId.length > 2048
      ) {
        throw new ProviderFault('CLI가 새 대화를 열지 못했어요. 로그인 상태를 확인해 주세요.')
      }
      sessionId = session.sessionId
      active(signal)
      prompting = true
      const result = record(
        await peer.request(
          'session/prompt',
          {
            sessionId,
            prompt: [{ type: 'text', text: asPrompt(turn.messages) }]
          },
          {
            timeoutMs: null,
            settle(response) {
              // Close the turn synchronously, before the framer delivers another line from the same read.
              prompting = false
              finishCancellation?.()
              if ('error' in response) throw response.error
              return response.value
            }
          }
        )
      )
      if (failure) throw failure
      active(signal)
      if (result.stopReason !== 'end_turn') {
        throw new ProviderFault(
          result.stopReason === 'max_tokens'
            ? 'CLI의 출력 한도에 도달했어요. 요청을 나눠 주세요.'
            : 'CLI가 답변을 완료하지 못했어요. 권한이나 사용 한도를 확인해 주세요.'
        )
      }
    } catch (error) {
      active(signal)
      throw protocolFailure(failure ?? error)
    } finally {
      signal.removeEventListener('abort', abort)
      await cancellation
      peer.close()
      await terminate(child)
      child.stdin.destroy()
      child.stdout.destroy()
    }
  } finally {
    await rm(cwd, { force: true, recursive: true, maxRetries: 3 }).catch(() => {})
  }
}
