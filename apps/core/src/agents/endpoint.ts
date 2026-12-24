import { request } from 'node:http'
import { hidden } from '../assistant/hidden.ts'
import { scrub } from '../secrets.ts'
import { connection } from './connection.ts'
import { readReply, refused, TooLong, type Call } from './replies.ts'
import {
  UsageLimit,
  type AgentOptions,
  type AgentUsage,
  type Connection,
  type Link,
  type Own,
  type Way
} from './way.ts'

// The model of a server speaks the chat completions protocol. It only answers, so the loop that makes
// an agent of it is here: it keeps the conversation, carries out what the model calls and goes on
// until it answers without a call. The address and the key of the endpoint never leave this file.

type Message = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  tool_call_id?: string
}
type Spent = Required<AgentUsage>

/** Times the model may call something before it has to answer. */
const rounds = 60
/** Characters a conversation may grow to before old answers of tools make room. */
export const longest = 300_000
const recent = 12
const leftOut = '(Left out to save room. Read it again if you need it.)'

const size = (messages: Message[]) =>
  messages.reduce(
    (sum, { content, tool_calls }) =>
      sum + (content?.length ?? 0) + (tool_calls ? JSON.stringify(tool_calls).length : 0),
    0
  )
function forget(message: Message) {
  if (message.role === 'tool' && message.content!.length > leftOut.length) message.content = leftOut
  for (const call of message.tool_calls ?? [])
    if (call.function.arguments.length > 1000) call.function.arguments = '{}'
}
/** What the person and the model said stays. What tools answered can be fetched again. */
function shorten(messages: Message[], strict: boolean) {
  if (!strict && size(messages) <= longest) return
  const latest = messages.findLastIndex((message) => message.tool_calls)
  const until = strict ? latest : messages.length - recent
  for (let i = 0; i < until && (strict || size(messages) > longest * 0.6); i++) forget(messages[i])
  if (!strict || latest < 0) return
  // What it has only just asked for is cut, so that it learns to ask for less.
  for (const message of messages.slice(latest + 1))
    if (message.role === 'tool' && message.content!.length > 4000)
      message.content = message.content!.slice(0, 4000) + '\n(Cut to save room. Read less at once.)'
}

/** Passes text on with the key covered, also one that arrives in two halves. */
function covering(key: string | undefined, pass: (text: string) => void) {
  let held = ''
  return {
    push(chunk: string) {
      if (!key) return pass(chunk)
      const text = (held + chunk).replaceAll(key, hidden())
      let start = Math.min(key.length - 1, text.length)
      while (start && !key.startsWith(text.slice(-start))) start--
      held = text.slice(text.length - start)
      if (text.length > start) pass(text.slice(0, text.length - start))
    },
    end() {
      if (held) pass(held)
      held = ''
    }
  }
}

/** The arguments as an object, or nothing when they are no JSON object. */
function argumentsOf(text: string): object | undefined {
  try {
    const value = JSON.parse(text || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** The door to the tools. It is not fetched, because that gives up on a tool that waits for the
 * person. */
function door(
  { url, token }: { url: string; token: string },
  method: string,
  params: object,
  signal: AbortSignal
) {
  return new Promise<any>((resolve, reject) => {
    const unavailable = () => reject(Error('agent_unavailable'))
    const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + token }
    request(url, { method: 'POST', headers, signal }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => (body += chunk)).on('error', unavailable)
      response.on('end', () => {
        try {
          const { result } = JSON.parse(body)
          if (result) resolve(result)
          else unavailable()
        } catch {
          unavailable()
        }
      })
    })
      .on('error', unavailable)
      .end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }))
  })
}

const known = ['unsupported_model', 'agent_refused', 'agent_unavailable']

const answer = (messages: Message[], id: string, content: string) =>
  messages.push({ role: 'tool', tool_call_id: id, content })

/** An endpoint refuses a conversation with calls that nobody answered. */
function answerTheRest(messages: Message[], why: string) {
  const at = messages.findLastIndex((message) => message.tool_calls)
  if (at < 0) return
  const answered = new Set(messages.slice(at).map((message) => message.tool_call_id))
  for (const { id } of messages[at].tool_calls!) if (!answered.has(id)) answer(messages, id, why)
}

const ruled = ({ instructions }: Own): Message[] =>
  instructions ? [{ role: 'system', content: instructions }] : []

function conversation(
  tools: AgentOptions['tools'],
  link: Link,
  messages: Message[],
  /** The last number it gave to a call that came without one. */
  sequence: number
): Connection {
  let functions: object[] = []
  let cancelled = new AbortController()
  /** What it has said of the answer that is still coming. */
  let said = ''
  link.signal.addEventListener('abort', () => (messages.length = 0), { once: true })

  function count(total: Spent, usage: AgentUsage) {
    for (const [name, value] of Object.entries(usage)) total[name as keyof Spent] += value
    link.usage({ ...total })
  }

  async function send(signal: AbortSignal) {
    const config = connection()
    if (!config?.url) throw Error('agent_unavailable')
    return fetch(config.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.key ? { authorization: 'Bearer ' + config.key } : {})
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        stream: true,
        stream_options: { include_usage: true },
        ...(functions.length ? { tools: functions } : {})
      }),
      signal,
      redirect: 'error'
    })
  }

  /** One answer of the model: what it says goes on as it comes, what it calls comes back. */
  async function ask(signal: AbortSignal, heard: (text: string) => void, total: Spent) {
    const key = connection()?.key
    let strict = false
    let again = true
    for (;;) {
      shorten(messages, strict)
      // It began to answer, and nobody has heard anything of it yet.
      let silent = false
      const text = covering(key, (part) => {
        silent = false
        heard(part)
      })
      try {
        const response = await send(signal)
        if (!response.ok) throw await refused(response)
        silent = true
        const calls = await readReply(response, {
          text: text.push,
          usage: (usage) => count(total, usage),
          alive: link.alive
        })
        text.end()
        return calls.map((call) => ({
          ...call,
          id: call.id || 'call_' + ++sequence,
          arguments: key ? call.arguments.replaceAll(key, hidden()) : call.arguments
        }))
      } catch (error) {
        if (signal.aborted) throw error
        if (error instanceof TooLong && !strict) {
          strict = true
          continue
        }
        // Whatever else went wrong may name the address.
        const named = error instanceof UsageLimit || known.includes((error as Error).message)
        const why = named ? (error as Error) : Error('agent_unavailable')
        // Some break off when the model writes a call badly. The next try is mostly a good one.
        if (!silent || !again || why.message !== 'agent_unavailable') throw why
        again = false
      }
    }
  }

  async function carryOut({ id, name, arguments: text }: Call, signal: AbortSignal) {
    const args = argumentsOf(text)
    if (!args || !tools)
      return answer(
        messages,
        id,
        'Nothing was done: the arguments were not valid JSON. Send the call again.'
      )
    const step = { id, kind: 'tool' as const, label: name, pages: [], changes: [] }
    link.step({ ...step, done: false })
    const result = await door(tools, 'tools/call', { name, arguments: args }, signal)
    link.step({ ...step, done: true, ...(result.isError ? { failed: true } : {}) })
    link.alive()
    answer(
      messages,
      id,
      result.content
        .map((part: { type: string; text?: string }) =>
          part.type === 'text' ? part.text : '(A file that cannot be shown here.)'
        )
        .join('\n')
    )
  }

  return {
    async open() {
      if (!connection()?.url) throw Error('agent_unavailable')
      if (!tools) return
      const listed = await door(tools, 'tools/list', {}, link.signal)
      functions = listed.tools.map((tool: any) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema }
      }))
    },
    async prompt(input) {
      cancelled = new AbortController()
      const signal = AbortSignal.any([link.signal, cancelled.signal])
      const total: Spent = {
        inputTokens: 0,
        cachedReadTokens: 0,
        outputTokens: 0,
        thoughtTokens: 0,
        totalTokens: 0
      }
      messages.push({ role: 'user', content: input })
      said = ''
      try {
        for (let round = 0; round < rounds; round++) {
          const calls = await ask(
            signal,
            (chunk) => {
              said += chunk
              link.text(chunk)
            },
            total
          )
          messages.push({
            role: 'assistant',
            // What it repeats of a secret does not stay in the conversation.
            content: scrub(said) || null,
            ...(calls.length
              ? {
                  tool_calls: calls.map(({ id, name, arguments: text }) => ({
                    id,
                    type: 'function' as const,
                    // Some endpoints refuse a history with arguments that are no JSON.
                    function: { name, arguments: argumentsOf(text) && text ? text : '{}' }
                  }))
                }
              : {})
          })
          said = ''
          if (!calls.length) return 'done'
          for (const call of calls) {
            signal.throwIfAborted()
            await carryOut(call, signal)
          }
        }
        throw Error('too_many_steps')
      } catch (error) {
        if (said) messages.push({ role: 'assistant', content: scrub(said) })
        said = ''
        answerTheRest(messages, 'Stopped before an answer came. It may not have happened.')
        if (cancelled.signal.aborted && !link.signal.aborted) return 'cancelled'
        throw error
      }
    },
    cancel: () => cancelled.abort(),
    split(own, other) {
      const copy = structuredClone(messages.filter(({ role }) => role !== 'system'))
      answerTheRest(copy, 'It goes on in this conversation.')
      if (said) copy.push({ role: 'assistant', content: scrub(said) })
      return conversation(own.tools, other, [...ruled(own), ...copy], sequence)
    }
  }
}

export const endpoint: Way = {
  notes: () => [
    'You have no web search, no working folder and no commands here, so when a request would take one of those, say that you cannot do it from here.'
  ],
  sees: [],
  own: false,
  connect: (own, link) => conversation(own.tools, link, ruled(own), 0)
}
