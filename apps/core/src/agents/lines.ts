import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { cleanEnv, run, type Launch } from '../desktop/host.ts'
import type { Link } from './session.ts'

/** The allowance of the model is used up. `until` is when it is free again, as far as that is known.
 * It stands here so that a connection can take it without the frame, which takes the connections. */
export class UsageLimit extends Error {
  constructor(readonly until?: Date) {
    super('usage_limit')
  }
}

type Heard = { id?: string | number; method: string; params?: any }

// WSL starts wsl.exe in the Windows home. Ask the same distribution and --cd
// target for the Linux path before giving the folder to an agent.
export async function agentCwd(host: string, cmd: Launch, signal: AbortSignal) {
  if (host === 'local') return cmd.cwd
  const cwd = await run({ ...cmd, args: [...cmd.args.slice(0, 5), '/bin/pwd'] }, 10000, signal)
  if (!cwd.startsWith('/') || cwd.includes('\n')) throw Error('agent_unavailable')
  return cwd
}

/** A process of its own that speaks JSON-RPC, one message on each line. When it ends, the
 * conversation is over. `stamp` goes on every message, for those who want one. */
export function speaker(
  cmd: Launch,
  { signal, stop, alive }: Pick<Link, 'signal' | 'stop' | 'alive'>,
  hear: (message: Heard) => void,
  stamp: Record<string, unknown> = {},
  env: NodeJS.ProcessEnv = {}
) {
  signal.throwIfAborted()
  const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()
  let sequence = 0
  const fail = () => stop(Error('agent_unavailable'))
  const child = spawn(cmd.file, cmd.args, {
    cwd: cmd.cwd,
    env: { ...cleanEnv(), ...env },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore']
  })
  child.once('close', fail)
  child.once('error', fail)
  child.stdin.on('error', fail)
  child.stdout.on('error', fail)
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  lines.on('error', fail)
  signal.addEventListener(
    'abort',
    () => {
      for (const { reject } of waiting.values()) reject(signal.reason)
      waiting.clear()
      lines.close()
      child.stdin.destroy()
      child.stdout.destroy()
      child.kill('SIGKILL')
    },
    { once: true }
  )
  lines.on('line', (line) => {
    if (signal.aborted) return
    let message: any
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (!message || typeof message !== 'object') return
    alive()
    if (typeof message.method === 'string') return hear(message)
    const pending = waiting.get(message.id)
    if (!pending) return
    waiting.delete(message.id)
    if (message.error || !message.result || typeof message.result !== 'object')
      pending.reject(Error('agent_rejected', { cause: message.error }))
    else pending.resolve(message.result)
  })
  const write = (data: object) => {
    if (!signal.aborted) child.stdin.write(JSON.stringify({ ...stamp, ...data }) + '\n')
  }
  return {
    write,
    request<T>(method: string, params: object) {
      return new Promise<T>((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason)
        waiting.set(++sequence, { resolve, reject })
        write({ id: sequence, method, params })
      })
    }
  }
}
export type Speaker = ReturnType<typeof speaker>

const lines = (text: string) => (text ? text.replace(/\n$/, '').split('\n') : [])
/** How many lines came and went between two versions of a text. */
export function difference(before: string, after: string) {
  const old = new Map<string, number>()
  for (const row of lines(before)) old.set(row, (old.get(row) ?? 0) + 1)
  let added = 0
  for (const row of lines(after)) {
    const left = old.get(row) ?? 0
    if (left) old.set(row, left - 1)
    else added++
  }
  return { added, removed: [...old.values()].reduce((a, b) => a + b, 0) }
}

/** The addresses in a text, without what belongs to the sentence around them. */
export const addresses = (text: string) =>
  [...text.matchAll(/https?:\/\/[^\s"'<>()\[\]{}|\\^`]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, ''))
