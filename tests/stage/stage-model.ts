// A stand-in for the model, for rehearsals only. The isolated Core still checks every tool call,
// does the work and saves the answer itself.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import type { InstructionResult, SessionAnchor } from '@aibo/protocol'

type Scene = 'voice' | 'issue' | 'selection'
type Call = { name: string; args: object }
/** The calls of one turn, in order. Each may go by what the one before it answered. */
type Script = ((answer: string) => Call | undefined)[]
type Message = { role: string; content: string | null }

const model = (scene: Scene) => 'synthetic-stage-' + scene
const request = '시험용 인증 세션'
export const syntheticVoice = '음성 재생과 자막을 확인하는 시험용 답변입니다.'
export const syntheticSelection = '선택한 카드의 화면 이동을 확인하는 시험용 답변입니다.'

const open = (thing: string): Call => ({ name: 'open', args: { thing } })
const scripts: Record<Scene, Script> = {
  voice: [],
  issue: [() => open('DR-1')],
  selection: [
    () => ({ name: 'read', args: { things: ['screen'] } }),
    (screen) => {
      const id = /^Chosen cards:\n(\S+)/m.exec(screen)?.[1]
      return id ? open(id) : undefined
    }
  ]
}
/** Opens a page of the allowed site that asks for a login, so that a session waits for the person. */
const signIn: Script = [
  () => open(new URL('/login', process.env.AIBO_BROWSER_ORIGINS!.split(',')[0]).href)
]

function send(response: ServerResponse, call: Call | undefined, text: string) {
  const delta = call
    ? {
        tool_calls: [
          {
            index: 0,
            id: randomUUID(),
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.args) }
          }
        ]
      }
    : { content: text }
  const choice = { delta, finish_reason: call ? 'tool_calls' : 'stop' }
  response.setHeader('content-type', 'text/event-stream')
  response.end('data: ' + JSON.stringify({ choices: [choice] }) + '\n\ndata: [DONE]\n\n')
}

export async function startStageModel(scene: Scene) {
  // The first turn of a scene with a sign-in makes the session. Every later one plays the scene.
  let first = scene === 'selection' ? undefined : signIn
  let script = scripts[scene]
  // What is said never matters, only who spoke last and what the tools answered.
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization)
      return res.writeHead(403).end()
    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 2 * 1024 * 1024) return res.writeHead(413).end()
      }
      const asked = JSON.parse(body)
      if (asked.model !== model(scene) || !asked.stream || !Array.isArray(asked.tools))
        return res.writeHead(400).end()
      const messages: Message[] = asked.messages
      const role = messages.at(-1)?.role
      if (role !== 'user' && role !== 'tool') return res.writeHead(400).end()
      if (role === 'user') {
        script = first ?? scripts[scene]
        first = undefined
      }
      const since = messages.slice(messages.findLastIndex((message) => message.role === 'user') + 1)
      const answers = since.filter((message) => message.role === 'tool')
      const call = script[answers.length]?.(answers.at(-1)?.content ?? '')
      send(res, call, scene === 'selection' ? syntheticSelection : syntheticVoice)
    } catch {
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  server.unref()
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return {
    server,
    env: {
      AIBO_MODEL_URL: 'http://127.0.0.1:' + address.port + '/v1/chat/completions',
      AIBO_MODEL: model(scene)
    }
  }
}

// Check the model the Core has selected before sending a turn. A Core without one answers as well,
// and another one would be somebody's real model.
export function checkStageModel(provider: string | null, scene: Scene) {
  if (!provider) throw Error('No model selected in Core. Start the isolated stand-in model.')
  const [host, selected, extra] = provider.split(' · ')
  if (!/^127\.0\.0\.1:\d+$/.test(host) || selected !== model(scene) || extra !== undefined)
    throw Error('Expected the isolated loopback stand-in model. Refusing to send a turn.')
}

export async function authAnchor(
  api: <T>(path: string, body?: object) => Promise<T>,
  base: string,
  projectId: string,
  scene: 'voice' | 'issue'
) {
  const { provider } = await api<{ provider: string | null }>(base + '/assistant/read-access')
  checkStageModel(provider, scene)
  const root = base + '/projects/' + projectId
  const before: SessionAnchor[] = await api(root + '/anchors')
  const id = randomUUID()
  const result: InstructionResult = await api(root + '/instructions', {
    id,
    projectId,
    prompt: request
  })
  const after: SessionAnchor[] = await api(root + '/anchors')
  const anchor = after.find((a) => !before.some((old) => old.id === a.id))
  assert.ok(
    result.id === id && anchor?.status === 'waiting_approval',
    'The stand-in model did not leave a session that waits for a sign-in'
  )
  return anchor
}

export function fixtureCommand(image: string, scene: 'voice' | 'issue') {
  const path = '/aibo/tests/stage/stage-model.ts'
  return [
    '--mount',
    'type=bind,source=' + fileURLToPath(import.meta.url) + ',target=' + path + ',readonly',
    '-e',
    'AIBO_ISOLATED_LAB=1',
    image,
    'node',
    '--import',
    'tsx',
    path,
    scene
  ]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const scene = process.argv[2]
  assert.ok(scene === 'voice' || scene === 'issue' || scene === 'selection')
  assert.ok(
    process.env.AIBO_ISOLATED_LAB === '1' &&
      process.env.DATABASE_URL === 'sqlite::memory:' &&
      process.env.DATA_ROOT === '/data' &&
      !process.env.AIBO_DESKTOP_TOKEN &&
      !process.env.AIBO_MODEL_KEY &&
      !process.env.AIBO_MODEL_URL &&
      !process.env.AIBO_MODEL,
    'The stand-in model requires an isolated Core with no existing model configuration'
  )
  const { env } = await startStageModel(scene)
  Object.assign(process.env, env)
  await import('../../apps/core/src/main.ts')
}
