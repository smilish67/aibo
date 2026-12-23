// Synthetic transport rehearsal only. The isolated Core still parses every tool
// call, checks access, performs the work and publishes its own receipts.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import type { Call } from '../../apps/core/src/assistant/toolkit.ts'
import type { InstructionResult, SessionAnchor } from '@aibo/protocol'

type Scene = 'voice' | 'issue' | 'selection'
const model = (scene: Scene) => 'synthetic-stage-' + scene
const title = '시험용 인증 세션'
export const syntheticVoice = '음성 재생과 자막을 확인하는 시험용 답변입니다.'
export const syntheticSelection = '선택한 카드의 화면 이동을 확인하는 시험용 답변입니다.'

// The runner creates the auth anchor before mobile testing starts. Every later
// turn repeats the selected read-only scene. Never inspect message content.
function plan(scene: Scene) {
  let setup = scene !== 'selection'
  return (): Call[] => {
    if (setup) {
      setup = false
      return [{ name: 'work', args: { action: 'start', title } }]
    }
    if (scene === 'issue') return [{ name: 'inspect', args: { target: 'DR-1', open: true } }]
    if (scene === 'selection')
      return [
        { name: 'review', args: { source: 'selection' } },
        { name: 'show', args: { index: 1 } }
      ]
    return []
  }
}

export async function startPlanner(scene: Scene) {
  const next = plan(scene)
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization)
      return res.writeHead(403).end()
    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length > 1024 * 1024) return res.writeHead(413).end()
      }
      const request = JSON.parse(body)
      if (request.model !== model(scene)) return res.writeHead(400).end()
      const planning = Array.isArray(request.tools)
      const role = request.messages.at(-1)?.role
      if ((!planning && scene !== 'selection') || (role !== 'user' && role !== 'tool'))
        return res.writeHead(400).end()
      const calls = planning && role === 'user' ? next() : []
      const message = calls.length
        ? {
            content: null,
            tool_calls: calls.map(({ name, args }, i) => ({
              id: 'stage-' + i,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) }
            }))
          }
        : { content: scene === 'selection' ? syntheticSelection : syntheticVoice }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message }] }))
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

// Check the actual Core selection before sending a turn. An unconfigured
// assistant can return HTTP 200 with a link to settings.
export function checkPlanner(provider: string | null, scene: Scene) {
  if (!provider) throw Error('No model selected in Core. Start the isolated stage planner.')
  const [host, selected, extra] = provider.split(' · ')
  if (!/^127\.0\.0\.1:\d+$/.test(host) || selected !== model(scene) || extra !== undefined)
    throw Error('Expected the isolated loopback stage planner. Refusing to send a turn.')
}

export async function authAnchor(
  api: <T>(path: string, body?: object) => Promise<T>,
  base: string,
  projectId: string,
  scene: 'voice' | 'issue'
) {
  const { provider } = await api<{ provider: string | null }>(base + '/assistant/read-access')
  checkPlanner(provider, scene)
  const root = base + '/projects/' + projectId
  const id = randomUUID()
  const result: InstructionResult = await api(root + '/instructions', { id, projectId, prompt: title })
  const anchors: SessionAnchor[] = await api(root + '/anchors')
  const anchor = anchors.find((a) => a.id === result.anchorId)
  assert.ok(
    result.id === id && anchor?.title === title && anchor.status === 'active',
    'Synthetic planner did not create an active authentication session'
  )
  return anchor
}

export function fixtureCommand(image: string, scene: 'voice' | 'issue') {
  const path = '/aibo/tests/stage/planner-fixture.ts'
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
    'Stage planner requires an isolated Core with no existing model configuration'
  )
  const { env } = await startPlanner(scene)
  Object.assign(process.env, env)
  await import('../../apps/core/src/main.ts')
}
