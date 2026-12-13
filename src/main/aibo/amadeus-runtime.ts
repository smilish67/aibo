import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { runAsWslUserAct } from '../wsl/discovery/wsl-user-act-scope'
import { requireUnusedWindowsPort, verifyAmadeusEndpoint } from './amadeus-endpoint'
import {
  AMADEUS_PORT,
  AmadeusFailure,
  amadeusStatus,
  inspectAmadeus,
  proofFromLine,
  readAmadeusInstallation,
  startAmadeusGuest,
  type AmadeusInstallation,
  type AmadeusStatus
} from './amadeus-installation'

export type { AmadeusStatus } from './amadeus-installation'
export const AMADEUS_ORIGIN = `http://127.0.0.1:${AMADEUS_PORT}`
export const AMADEUS_PAGE = `${AMADEUS_ORIGIN}/float.html`
export type AmadeusConnection = Readonly<{ origin: string; page: string; owned: boolean }>

const stopped = () => new AmadeusFailure('아마데우스 연결을 취소했어요.')
const changed = () =>
  new AmadeusFailure('아마데우스 설치가 바뀌었어요. 새로 확인한 뒤 연결해 주세요.')
const unavailable = () =>
  new AmadeusFailure('아마데우스를 시작하지 못했어요. WSL과 설치 상태를 확인해 주세요.')

async function lineFrom(
  child: ChildProcessWithoutNullStreams,
  signal: AbortSignal,
  accept: (line: string) => boolean
): Promise<string> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    let text = ''
    let size = 0
    function cleanup() {
      child.stdout.off('data', onChunk)
      signal.removeEventListener('abort', abort)
    }
    function abort() {
      cleanup()
      reject(signal.reason)
    }
    function onChunk(part: Buffer) {
      size += part.length
      if (size > 16384) {
        cleanup()
        reject(unavailable())
        return
      }
      text += part.toString('utf8')
      const lines = text.split('\n')
      text = lines.pop()!
      for (const line of lines) {
        if (accept(line.trim())) {
          cleanup()
          resolve(line.trim())
          return
        }
      }
    }
    signal.addEventListener('abort', abort, { once: true })
    child.stdout.on('data', onChunk)
  })
}

class AmadeusPipe {
  private readonly closed = Promise.withResolvers<void>()
  private owned = false
  constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    lost: () => void
  ) {
    child.once('exit', lost)
    child.once('close', () => {
      this.closed.resolve()
      lost()
    })
    child.on('error', lost)
    for (const stream of [child.stdin, child.stdout, child.stderr]) {
      stream.on('error', lost)
    }
    child.stderr.resume()
  }

  async open(
    installation: AmadeusInstallation,
    fingerprint: string,
    signal: AbortSignal
  ): Promise<AmadeusConnection> {
    const child = this.child
    const proof = proofFromLine(
      await lineFrom(child, signal, (s) => s === 'busy' || s.startsWith('{'))
    )
    if (amadeusStatus(installation, proof).fingerprint !== fingerprint) {
      throw changed()
    }
    if (proof.mode !== 'owned' && proof.mode !== 'shared') {
      throw unavailable()
    }
    if (proof.mode === 'owned') {
      await requireUnusedWindowsPort(AMADEUS_PORT, signal)
    }
    signal.throwIfAborted()
    this.owned = proof.mode === 'owned'
    const banner = this.owned
      ? lineFrom(child, signal, (s) => s.endsWith(`http://localhost:${AMADEUS_PORT}`))
      : undefined
    child.stdin.write('G')
    await banner
    child.stdout.resume()
    await verifyAmadeusEndpoint(AMADEUS_PORT, proof, signal)
    return Object.freeze({ origin: AMADEUS_ORIGIN, page: AMADEUS_PAGE, owned: this.owned })
  }

  async release(): Promise<void> {
    // Only this private stdin can end our server. A shared session owns just its guest observer.
    if (!this.child.stdin.destroyed) {
      this.child.stdin.end(this.owned ? 'Q\n' : undefined)
    }
    const timeout = setTimeout(() => {
      this.child.stdout.destroy()
      this.child.stderr.destroy()
      this.child.stdin.destroy()
      this.child.unref()
      this.closed.resolve()
    }, 12000)
    await this.closed.promise
    clearTimeout(timeout)
  }
}

type Attempt = {
  fingerprint: string
  cancel: AbortController
  result: PromiseWithResolvers<AmadeusConnection>
  connection?: AmadeusConnection
  pipe?: AmadeusPipe
  ending?: Promise<void>
}

export class AmadeusRuntime {
  private readonly lifetime = new AbortController()
  private attempt?: Attempt
  private stopCount = 0
  constructor(private readonly options: { onDisconnect?: () => void } = {}) {}

  async isInstalled(): Promise<boolean> {
    return !this.lifetime.signal.aborted && !!(await readAmadeusInstallation(this.lifetime.signal))
  }
  async inspect(signal?: AbortSignal): Promise<AmadeusStatus> {
    if (this.lifetime.signal.aborted) {
      return { available: false }
    }
    return inspectAmadeus(
      signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal
    )
  }
  get current(): AmadeusConnection | undefined {
    return this.attempt?.ending ? undefined : this.attempt?.connection
  }

  async start(fingerprint: string): Promise<AmadeusConnection> {
    if (this.lifetime.signal.aborted) {
      throw stopped()
    }
    if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) {
      throw changed()
    }
    if (this.attempt?.ending) {
      const stopCount = this.stopCount
      await this.attempt.ending
      if (this.stopCount !== stopCount) {
        throw stopped()
      }
      return this.start(fingerprint)
    }
    if (this.attempt) {
      if (this.attempt.fingerprint !== fingerprint) {
        throw changed()
      }
      return this.attempt.result.promise
    }
    const attempt: Attempt = {
      fingerprint,
      cancel: new AbortController(),
      result: Promise.withResolvers<AmadeusConnection>()
    }
    this.attempt = attempt
    void this.connect(attempt)
    return attempt.result.promise
  }

  private async connect(attempt: Attempt): Promise<void> {
    const deadline = AbortSignal.timeout(45000)
    const signal = AbortSignal.any([attempt.cancel.signal, deadline])
    const lost = () => {
      if (attempt.ending || attempt.cancel.signal.aborted) {
        return
      }
      if (attempt.connection) {
        void this.release(attempt)
        this.options.onDisconnect?.()
      } else {
        attempt.cancel.abort(unavailable())
      }
    }
    try {
      const installation = await readAmadeusInstallation(signal)
      signal.throwIfAborted()
      if (!installation) {
        throw unavailable()
      }
      const connection = await runAsWslUserAct(installation.distribution, () => {
        signal.throwIfAborted()
        attempt.pipe = new AmadeusPipe(startAmadeusGuest(installation), lost)
        return attempt.pipe.open(installation, attempt.fingerprint, signal)
      })
      signal.throwIfAborted()
      attempt.connection = connection
      attempt.result.resolve(connection)
    } catch (error) {
      const failure =
        error instanceof AmadeusFailure
          ? error
          : deadline.aborted
            ? new AmadeusFailure(
                '아마데우스 연결 시간이 길어져 중단했어요. 잠시 후 다시 연결해 주세요.'
              )
            : attempt.ending
              ? stopped()
              : unavailable()
      await this.release(attempt)
      attempt.result.reject(failure)
    }
  }

  private release(attempt: Attempt): Promise<void> {
    attempt.ending ??= Promise.resolve()
      .then(() => attempt.pipe?.release())
      .finally(() => {
        if (this.attempt === attempt) {
          this.attempt = undefined
        }
      })
    attempt.cancel.abort(stopped())
    return attempt.ending
  }
  async stop(): Promise<void> {
    this.stopCount++
    if (this.attempt) {
      await this.release(this.attempt)
    }
  }
  async dispose(): Promise<void> {
    this.lifetime.abort()
    await this.stop()
  }
}
