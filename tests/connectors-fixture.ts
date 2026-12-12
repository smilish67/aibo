import { createServer } from 'node:http'
import { modernVersion } from '../src/shared/connectors'
import type { Vault } from '../src/main/providers/storage'

export const demoToken = 'only_fake_Aibo_94727624'
export const demoSession = 'mock_mcp_session_d643'
export const unavailableVault: Vault = {
  async available() {
    return false
  },
  async encrypt() {
    throw Error('not a vault')
  },
  async decrypt() {
    throw Error('not a vault')
  }
}
export function fakeVault(): Vault {
  let memory = ''
  return {
    async available() {
      return true
    },
    async encrypt(text) {
      memory = text
      return Buffer.from('inert bytes')
    },
    async decrypt() {
      return memory
    }
  }
}
export async function fixture() {
  const calls: {
    method: string
    headers: Record<string, string | string[] | undefined>
    params: Record<string, any>
  }[] = []
  const mode = {
    legacy: false,
    transport: 'json',
    status: 0,
    version: '2025-11-25',
    hold: '',
    leak: false,
    malformed: false,
    changed: false,
    loop: false,
    drop: false,
    incomplete: false,
    secret: false,
    invalidOutput: false,
    empty: false,
    noVersion: false,
    duplicate: false
  }
  const tool = {
    name: 'weather.lookup',
    title: '산책 날씨',
    description: '도시를 입력하면 산책 시간대의 날씨를 찾아요.',
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '도시 이름', minLength: 2, 'x-mcp-header': 'City' },
        days: { type: 'integer', minimum: 1, maximum: 7 },
        format: { type: 'string', enum: ['short', 'full'] },
        forecast: { type: 'boolean' }
      },
      required: ['city'],
      additionalProperties: false
    },
    outputSchema: {
      type: 'object',
      properties: { temperature: { type: 'number' } },
      required: ['temperature']
    }
  }
  const extra = {
    name: 'calendar.check',
    description: '시간 조회',
    inputSchema: { type: 'object', properties: {} }
  }
  const server = createServer(async (req, res) => {
    const data: Buffer[] = []
    for await (const part of req) data.push(part)
    const parsed = data.length
      ? JSON.parse(Buffer.concat(data).toString('utf8'))
      : { method: req.method }
    const { method, params = {}, id } = parsed
    calls.push({ method, params, headers: req.headers })
    if (mode.hold === method) return
    if (mode.status) {
      res.writeHead(mode.status, { Location: '/elsewhere' })
      res.end('testing ' + demoToken)
      return
    }
    if (req.method === 'DELETE') {
      res.writeHead(204)
      res.end()
      return
    }
    if (method === 'notifications/initialized') {
      res.writeHead(202)
      res.end()
      return
    }
    if (mode.legacy && method === 'server/discover') {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        mode.empty
          ? ''
          : JSON.stringify({
              jsonrpc: '2.0',
              id,
              error: { code: mode.noVersion ? -32022 : -32601, message: 'unsupported' }
            })
      )
      return
    }
    let result: unknown = {}
    const capabilities = { tools: {} }
    if (method === 'server/discover') result = { supportedVersions: [modernVersion], capabilities }
    if (method === 'initialize') {
      result = {
        protocolVersion: mode.version,
        capabilities,
        serverInfo: { name: 'fake', version: '1' }
      }
      res.setHeader('Mcp-Session-Id', demoSession)
    }
    if (method === 'tools/list') {
      result = params.cursor
        ? {
            tools: [mode.duplicate ? { name: tool.name } : extra],
            nextCursor: mode.loop ? 'page2' : undefined
          }
        : {
            tools: [
              { ...tool, description: mode.changed ? '설명 바뀜' : tool.description },
              { name: 'run_shell', inputSchema: { type: 'object' } },
              {
                name: 'unsafe',
                inputSchema: {
                  type: 'object',
                  properties: { arg: { 'x-mcp-header': 'x\nBad', type: 'string' } }
                }
              }
            ],
            nextCursor: 'page2'
          }
    }
    if (method === 'tools/call') {
      if (mode.drop) {
        res.destroy()
        return
      }
      result = mode.incomplete
        ? { resultType: 'input_required', inputRequests: [{ method: 'sampling/createMessage' }] }
        : {
            content: [
              {
                type: 'text',
                text: mode.leak
                  ? demoToken
                  : mode.secret
                    ? demoSession
                    : '아침은 맑아요.\n비가 내리기 전에 돌아오세요.'
              },
              { type: 'image', mimeType: 'image/png', data: 'never display this' },
              { type: 'resource_link', uri: 'https://does-not-exist.invalid/foo' }
            ],
            structuredContent: { temperature: mode.invalidOutput ? '잘못된 값' : 18 }
          }
    }
    const response = JSON.stringify({
      jsonrpc: '2.0',
      id: mode.malformed ? 'wrong-id' : id,
      result
    })
    if (mode.transport === 'sse') {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
      res.write(': keep alive\r\n\r\n')
      res.write(
        'event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\r\n\r\n'
      )
      const chunk = Buffer.from('data: ' + response + '\r\n\r\n')
      const index = Math.max(1, chunk.indexOf('아침') + 1)
      res.write(chunk.subarray(0, index))
      res.write(chunk.subarray(index))
      // The client must finish on the matching event, even if the server keeps the stream open.
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(response)
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('fixture failed')
  const endpoint = 'http://127.0.0.1:' + address.port + '/mcp'
  const settings = {
    endpoint,
    mode: 'auto',
    label: '산책 도우미',
    token: demoToken,
    credential: 'session'
  }
  return {
    mode,
    tool,
    calls,
    endpoint,
    settings,
    stop: async () => {
      const done = new Promise<void>((resolve) => server.close(() => resolve()))
      server.closeAllConnections()
      await done
    }
  }
}
