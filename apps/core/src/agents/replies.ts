import { UsageLimit, type AgentUsage } from './session.ts'

// What a chat completions endpoint sends back, as one object or piece by piece, and what its
// refusals mean.

export type Call = { id: string; name: string; arguments: string }
/** The endpoint will not take a conversation this long. */
export class TooLong extends Error {
  constructor() {
    super('agent_unavailable')
  }
}
type Listener = {
  text: (chunk: string) => void
  usage: (usage: AgentUsage) => void
  /** Something arrived. */
  alive: () => void
}

/** Bytes, with all that a stream wraps around its words. */
const most = 8_000_000

function refusal(status: number, body: any, retryAfter?: string | null) {
  const error = body?.error ?? body
  const code = [error?.code, error?.type].filter((part) => typeof part === 'string').join(' ')
  const message = typeof error === 'string' ? error : String(error?.message ?? '')
  const said = code + ' ' + message
  if (status === 429 || /rate_limit|insufficient_quota/.test(code)) {
    const seconds = Number(retryAfter)
    const until = retryAfter
      ? new Date(Number.isFinite(seconds) ? Date.now() + seconds * 1000 : retryAfter)
      : undefined
    return new UsageLimit(until && Number.isFinite(until.getTime()) ? until : undefined)
  }
  if (status === 413 || /context_length|context window|maximum context|too (long|large)/i.test(said))
    return new TooLong()
  if (/content_filter|content_policy/.test(code)) return Error('agent_refused')
  if (
    status === 404 ||
    /model_not_found|invalid_model/.test(code) ||
    /\bmodel\b.{0,120}\b(not found|does not exist|unknown)\b/i.test(message)
  )
    return Error('unsupported_model')
  return Error('agent_unavailable')
}

async function* chunks(response: Response) {
  if (!response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > most) throw Error('agent_unavailable')
      yield decoder.decode(value, { stream: true })
    }
    yield decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** Why the endpoint would not answer. */
export async function refused(response: Response) {
  let body = ''
  for await (const chunk of chunks(response)) body += chunk
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    parsed = undefined
  }
  return refusal(response.status, parsed, response.headers.get('retry-after'))
}

function spent(usage: any): AgentUsage {
  const count = (value: unknown) => (typeof value === 'number' ? value : 0)
  const cached = count(usage.prompt_tokens_details?.cached_tokens)
  return {
    inputTokens: count(usage.prompt_tokens) - cached,
    cachedReadTokens: cached,
    outputTokens: count(usage.completion_tokens),
    thoughtTokens: count(usage.completion_tokens_details?.reasoning_tokens),
    totalTokens: count(usage.total_tokens)
  }
}

const written = (args: unknown) =>
  typeof args === 'string' ? args : args && typeof args === 'object' ? JSON.stringify(args) : ''

/** Takes in one object, whole or a piece of a stream. */
function collector(listener: Listener) {
  const calls: (Call & { index?: number })[] = []
  let finished = false

  /** The pieces of one call go by its number, by its id, or simply follow each other. */
  function belongsTo(piece: any) {
    if (typeof piece.index === 'number') return calls.find((call) => call.index === piece.index)
    if (piece.id) return calls.find((call) => call.id === piece.id)
    return piece.function?.name ? undefined : calls.at(-1)
  }
  function add(piece: any) {
    let call = belongsTo(piece)
    if (!call) calls.push((call = { id: '', name: '', arguments: '', index: piece.index }))
    call.id ||= String(piece.id ?? '')
    call.name ||= String(piece.function?.name ?? '')
    call.arguments += written(piece.function?.arguments)
  }
  return {
    take(value: any) {
      if (value?.error) throw refusal(200, value)
      if (value?.usage) listener.usage(spent(value.usage))
      const choice = value?.choices?.[0]
      if (!choice) return
      const said = choice.delta ?? choice.message
      if (['content_filter', 'refusal'].includes(choice.finish_reason) || said?.refusal)
        throw Error('agent_refused')
      if (typeof said?.content === 'string' && said.content) listener.text(said.content)
      for (const piece of said?.tool_calls ?? [])
        add(choice.delta ? piece : { ...piece, index: undefined })
      if (choice.finish_reason || choice.message) finished = true
    },
    end() {
      finished = true
    },
    calls() {
      // A stream that breaks off in the middle must not pass for an answer.
      if (!finished) throw Error('agent_unavailable')
      return calls.map(({ index: _, ...call }) => call)
    }
  }
}

/** The calls the model made. What it said is passed on as it arrives. */
export async function readReply(response: Response, listener: Listener): Promise<Call[]> {
  const reply = collector(listener)
  let rest = ''
  let whole = false
  const line = (text: string) => {
    if (!text.startsWith('data:')) return
    const data = text.slice(5).trim()
    if (data === '[DONE]') return reply.end()
    if (data) reply.take(JSON.parse(data))
  }
  for await (const chunk of chunks(response)) {
    listener.alive()
    rest += chunk
    // An endpoint that does not stream sends one object instead.
    whole ||= rest.trimStart().startsWith('{')
    if (whole) continue
    const lines = rest.split('\n')
    rest = lines.pop()!
    for (const text of lines) line(text)
  }
  if (whole) reply.take(JSON.parse(rest))
  else line(rest)
  return reply.calls()
}
