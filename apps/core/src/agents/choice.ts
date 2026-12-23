import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentChoice, type BrainChoice } from '@aibo/protocol'
import { z } from 'zod'
import { createAgentSession, type AgentOptions, type Engine } from './session.ts'
import { codexModels } from './codex.ts'
import { connection } from './connection.ts'
import { embedded, launch, run } from '../desktop/host.ts'

export const defaultModel = 'gemini-4-neon-high'
export type ModelItem = { id: string; name: string }
/** The kinds of agent that can be Aibo, by name. */
export const AgentName = z.enum(['agy', 'codex'])
async function agyModels(host: string, signal?: AbortSignal): Promise<ModelItem[]> {
  const raw = await run(await launch(host, 'agy', ['models'], tmpdir()), 22000, signal)
  return raw.split(/\r?\n/).flatMap((line) => {
    const fields = line.split('\t')
    if (fields.length !== 2) return []
    const [id, name] = fields.map((value) => value.trim())
    return [{ id, name }]
  })
}
/** The models an agent says it has on that machine. */
export async function catalog(
  { agent, host, data }: Pick<Engine, 'agent' | 'host' | 'data'>,
  signal?: AbortSignal
): Promise<ModelItem[]> {
  const listed = agent === 'agy' ? await agyModels(host, signal) : await codexModels(data, host, signal)
  const choices = new Map<string, string>()
  for (const { id, name } of listed)
    if (name && AgentChoice.shape.model.safeParse(id).success) choices.set(id, name.slice(0, 128))
  return [...choices].map(([id, name]) => ({ id, name }))
}

/** What the person chose, with everything a connection needs. Nothing when they chose none. */
export const engineOf = (data: string, { agent, host, model }: BrainChoice): Engine | undefined =>
  agent === 'off'
    ? undefined
    : { agent, host, data, model: model ?? (agent === 'agy' ? defaultModel : '') }

/** Who is Aibo: on a PC what its owner chose, on a server the model that is set for it. */
export async function companionEngine(
  data: string,
  chosenOnPc: () => Promise<Engine | undefined>
): Promise<Engine | undefined> {
  if (embedded()) return chosenOnPc()
  if (connection()) return { agent: 'endpoint', host: '', model: '', data }
}

/** A conversation in an empty folder, for one question. It can do nothing but answer. */
async function alone<T>(
  engine: Engine,
  signal: AbortSignal,
  task: (session: ReturnType<typeof createAgentSession>) => Promise<T>
) {
  signal.throwIfAborted()
  const folder = await mkdtemp(join(tmpdir(), 'aibo-brain-'))
  const options: AgentOptions = { ...engine, folder, instructions: '', answers: true }
  const session = createAgentSession(options)
  signal.addEventListener('abort', session.close, { once: true })
  try {
    return await task(session)
  } finally {
    signal.removeEventListener('abort', session.close)
    session.close()
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

const states = ['missing_tool', 'unsupported_model', 'login_required'] as const
export type ConnectionState = 'ready' | 'unavailable' | 'timeout' | (typeof states)[number]
/** Whether this choice would work. The model is not asked anything. */
export async function checkBrain(engine: Engine, signal: AbortSignal): Promise<ConnectionState> {
  const deadline = AbortSignal.timeout(25_000)
  try {
    await alone(engine, AbortSignal.any([signal, deadline]), (session) => session.ready())
    return 'ready'
  } catch (error) {
    if (deadline.aborted) return 'timeout'
    const { message, code } = error as Error & { code?: string }
    return states.find((state) => state === message || state === code) ?? 'unavailable'
  }
}

/** One answer to one question, in at most `most` milliseconds. */
export function askBrain(engine: Engine, input: string, signal?: AbortSignal, most = 90_000) {
  const deadline = AbortSignal.timeout(most)
  return alone(engine, signal ? AbortSignal.any([signal, deadline]) : deadline, async (session) => {
    let answer = ''
    await session.prompt(input, {
      text: (chunk) => (answer += chunk),
      step() {},
      permission: async () => false
    })
    if (!answer.trim()) throw Error('agent_unavailable')
    return answer.trim()
  })
}
