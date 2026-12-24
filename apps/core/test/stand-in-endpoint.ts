import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import type { TestContext } from 'node:test'

// A stand-in for the model of a server. Like the stand-in for the agent of a PC, it does what is
// written in the message of the user, as a list of steps. A test may answer in its own way instead.

export type Message = {
  role: string
  content: string | null
  tool_calls?: { id: string; function: { name: string; arguments: string } }[]
  tool_call_id?: string
}
export type Asked = {
  model: string
  messages: Message[]
  tools?: {
    function: {
      name: string
      description: string
      parameters: { properties: Record<string, { enum?: string[] }> }
    }
  }[]
  stream: boolean
  authorization?: string
}
export type Answer = {
  text?: string
  calls?: { name: string; args: object | string; id?: string }[]
}
type Options = {
  stream?: boolean
  /** Nothing when it has written the response itself. */
  answer?: (asked: Asked, response: ServerResponse) => Answer | void | Promise<Answer | void>
}

/** What a tool answered, as the steps expect it. */
function read(content: string) {
  const facts = content.startsWith('{') ? JSON.parse(content.split('\n')[0]) : undefined
  const page = facts ? content.split('\n').slice(1).join('\n') : content
  return { status: 'result', ...facts, ...(page ? { page } : {}) }
}

/** Steps for a request in plain words, by these words. */
export const scripts = new Map<string, unknown>()

export async function scripted({ messages, tools }: Asked): Promise<Answer> {
  const at = messages.findLastIndex((message) => message.role === 'user')
  const input = messages[at].content!
  const answers = messages.slice(at + 1).filter((message) => message.role === 'tool')
  // A key in the words of the person never gets this far. A test has the model say one with a ¦ in it.
  const noted = /^What you noted down for it: (.*)$/m.exec(input)?.[1]
  // What whoever makes something does stands in the words that wanted it, by its name.
  const [, made] =
    /App notice: (?:you are the one at the desk now\. Make|the user has said something about) “(.+?)”/.exec(
      input
    ) ?? []
  const plan = (words: string) =>
    (scripts.has(words) ? JSON.stringify(scripts.get(words)) : words).replaceAll('¦', '')
  const steps = plan(noted ?? input.split('User: ').at(-1)!)
  const desk = made
    ? (JSON.parse(steps) as [string, any][]).find(([name, value]) => name === 'desk' && value[made])
    : undefined
  const script = desk ? JSON.stringify(desk[1][made]) : steps
  if (!script.startsWith('[')) return { text: '네.' }
  let used = 0
  let text = ''
  for (const [name, value] of JSON.parse(script)) {
    if (name === 'say') text += value
    else if (name === 'desk') continue
    else if (name === 'told') text += JSON.stringify(input.split('Now: ')[0]) + '\n'
    else if (name === 'tools')
      text += JSON.stringify({ tools: tools?.map((tool) => tool.function.name) }) + '\n'
    else if (name === 'wait') await new Promise((resolve) => setTimeout(resolve, value))
    else {
      const [tool, args] = name === 'quiet' ? value : [name, value]
      if (used >= answers.length) return { text, calls: [{ name: tool, args }] }
      // What came before this call was said with it.
      const answer = answers[used++].content!
      text = name === 'quiet' ? '' : JSON.stringify(read(answer)) + '\n'
    }
  }
  return { text }
}

export const usage = { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }
const halves = (text: string) => [text.slice(0, text.length >> 1), text.slice(text.length >> 1)]
const written = (args: object | string) => (typeof args === 'string' ? args : JSON.stringify(args))

function whole(response: ServerResponse, { text, calls = [] }: Answer) {
  response.setHeader('content-type', 'application/json')
  const tool_calls = calls.map(({ name, args, id }) => ({
    ...(id === '' ? {} : { id: id ?? randomUUID() }),
    type: 'function',
    function: { name, arguments: written(args) }
  }))
  const message = { role: 'assistant', content: text || null, ...(calls.length ? { tool_calls } : {}) }
  response.end(
    JSON.stringify({
      choices: [{ message, finish_reason: calls.length ? 'tool_calls' : 'stop' }],
      usage
    })
  )
}

export const event = (value: object) => 'data: ' + JSON.stringify(value) + '\n\n'
export const delta = (delta: object, finish_reason: string | null = null) =>
  event({ choices: [{ delta, finish_reason }] })

/** Words and arguments arrive in halves, and several calls one into the other. */
function stream(response: ServerResponse, { text, calls = [] }: Answer) {
  response.setHeader('content-type', 'text/event-stream')
  if (text) for (const content of halves(text)) response.write(delta({ content }))
  calls.forEach(({ name, id }, index) =>
    response.write(
      delta({
        tool_calls: [
          {
            index,
            ...(id === '' ? {} : { id: id ?? randomUUID() }),
            function: { name, arguments: '' }
          }
        ]
      })
    )
  )
  for (const half of [0, 1])
    calls.forEach(({ args }, index) => {
      const part = halves(written(args))[half]
      response.write(delta({ tool_calls: [{ index, function: { arguments: part } }] }))
    })
  response.write(delta({}, calls.length ? 'tool_calls' : 'stop'))
  response.write(event({ choices: [], usage }))
  response.end('data: [DONE]\n\n')
}

/** Listens on this computer only and is set as the model of the server until the test is over. */
export async function standIn(t: TestContext, { stream: streams = true, answer }: Options = {}) {
  const asked: Asked[] = []
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const body = {
      ...JSON.parse(Buffer.concat(chunks).toString()),
      authorization: request.headers.authorization
    } as Asked
    asked.push(body)
    const said = answer ? await answer(body, response) : await scripted(body)
    if (said) (streams ? stream : whole)(response, said)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  const key = 'dummy-key-' + randomUUID()
  const url = `http://127.0.0.1:${port}/v1/chat/completions`
  const names = ['AIBO_MODEL_URL', 'AIBO_MODEL', 'AIBO_MODEL_KEY', 'AIBO_DESKTOP_TOKEN']
  const before = names.map((name) => [name, process.env[name]] as const)
  Object.assign(process.env, { AIBO_MODEL_URL: url, AIBO_MODEL: 'stand-in', AIBO_MODEL_KEY: key })
  delete process.env.AIBO_DESKTOP_TOKEN
  t.after(async () => {
    for (const [name, value] of before)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    server.closeAllConnections()
    server.close()
  })
  return { asked, key, url }
}
