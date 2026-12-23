import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'

/** Agents that exist but never run, in a home of their own. */
export async function machine(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), 'aibo-home-'))
  const bin = join(home, '.local', 'bin')
  await mkdir(bin, { recursive: true })
  for (const name of ['agy', 'claude', 'codex', 'opencode', 'gemini']) {
    await writeFile(join(bin, name), '#!/bin/sh\nexit 1\n')
    await chmod(join(bin, name), 0o755)
  }
  const { HOME, PATH, AIBO_DESKTOP_TOKEN } = process.env
  process.env.HOME = home
  process.env.PATH = bin + ':/usr/bin:/bin'
  process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  t.after(async () => {
    process.env.HOME = HOME
    process.env.PATH = PATH
    if (AIBO_DESKTOP_TOKEN === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = AIBO_DESKTOP_TOKEN
    await rm(home, { recursive: true, force: true })
  })
  return { home, bin }
}
type Message = {
  op: string
  ask: number
  target?: { projectId: string; areaId: string; tabId: string }
  key?: string
  keys?: string[]
  url?: string
  step?: { do: string; on?: number; text?: string; url?: string; files?: string[]; times?: number }
  person?: boolean
  yes?: boolean
  width?: number
  height?: number
  spec?: { file: string; args: string[] }
  text?: string
  window?: string
  name?: string
  id?: string
}
/** Stands in for the window's process, which holds the real terminals, and on Windows reaches the
 * other programs. */
export function windowProcess({ programs = false } = {}) {
  const asked: Message[] = []
  const pc = {
    programs,
    asked,
    answers: {} as Record<string, unknown>,
    receive: undefined as unknown as (message: object) => Promise<void>,
    send(message: Message) {
      asked.push(message)
      if (message.ask)
        queueMicrotask(() => {
          const answer = pc.answers[message.op]
          const value = typeof answer === 'function' ? answer(message) : answer
          void pc.receive(
            value instanceof Error
              ? { reply: message.ask, error: value.message, detail: value.cause }
              : { reply: message.ask, value: value ?? null }
          )
        })
    },
    of: (op: string) => asked.filter((m) => m.op === op)
  }
  return pc
}
