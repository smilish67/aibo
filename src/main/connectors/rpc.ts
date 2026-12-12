import { randomUUID } from 'node:crypto'
import {
  connectorLimits,
  handshakeVersions,
  modernVersion,
  record,
  type ConnectionMode,
  type ConnectorOutput,
  type ConnectorVersion
} from '../../shared/connectors'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { active, ConnectorError, inspectJson, invalid, plain, uncertain } from './checks'
import { headerValue, parameters, toolFrom, validate, type StoredTool } from './schema'
import { statusError, type Answer, type Post } from './transport'

type Params = Record<string, unknown>
type Opts = { endpoint: string; address: string; bearer: string; mode: ConnectionMode; post: Post }
const meta = {
  'io.modelcontextprotocol/protocolVersion': modernVersion,
  'io.modelcontextprotocol/clientInfo': { name: 'Aibo', version: '1.0' },
  'io.modelcontextprotocol/clientCapabilities': {}
}
const versionFailure =
  '지원하는 MCP 버전이 맞지 않아요. 2026 요청별 연결 또는 2025 초기화 방식으로 다시 연결하세요.'
const invalidContent = '서버가 인증 정보를 응답에 포함해 표시하지 않았어요.'
const challenge = '서버가 추가 입력이나 파일 접근을 요청했어요. 응답하거나 다시 호출하지 않았어요.'
const none = '도구 목록 기능을 제공하지 않는 MCP 서버예요.'
export class RpcClient {
  version?: ConnectorVersion
  private session?: string
  constructor(private options: Opts) {}
  get hasSession() {
    return !!this.session
  }
  private headers() {
    const fields: Record<string, string> = {}
    if (this.options.bearer) fields.Authorization = 'Bearer ' + this.options.bearer
    if (this.session) fields['Mcp-Session-Id'] = this.session
    if (this.version) fields['MCP-Protocol-Version'] = this.version
    return fields
  }
  private async send(signal: AbortSignal, message?: Params, headers = this.headers()) {
    active(signal)
    try {
      const { endpoint, address, post } = this.options
      const response = await post({ endpoint, address, message, headers, signal })
      active(signal)
      if (response.value !== undefined) {
        const raw = JSON.stringify(response.value)
        if (
          (this.options.bearer && raw.includes(this.options.bearer)) ||
          (this.session && this.session.length >= 8 && raw.includes(this.session))
        )
          throw new ConnectorError(invalidContent)
      }
      return response
    } catch (error) {
      active(signal)
      if (error instanceof ConnectorError) throw error
      throw new ConnectorError(invalid)
    }
  }
  private response(answer: Answer, id: string) {
    if (answer.status !== 200) throw statusError(answer.status)
    const r = answer.value
    if (!record(r) || r.jsonrpc !== '2.0' || r.id !== id || 'method' in r)
      throw new ConnectorError(invalid)
    if ('error' in r) {
      if (record(r.error) && r.error.code === -32601)
        throw new ConnectorError(
          '서버에서 해당 메서드를 지원하지 않아요. 도구 목록을 다시 읽어 주세요.'
        )
      if (record(r.error) && r.error.code === -32602)
        throw new ConnectorError('서버가 입력값을 거부했어요. 도구 규칙과 인수를 확인해 주세요.')
      throw new ConnectorError('MCP 서버가 요청을 거부했어요. 연결과 권한을 확인해 주세요.')
    }
    if (!record(r.result)) throw new ConnectorError(invalid)
    if ('inputRequests' in r.result || (r.result.resultType && r.result.resultType !== 'complete'))
      throw new ConnectorError(challenge)
    return r.result
  }
  private async rpc(method: string, params: Params, signal: AbortSignal, mirror: Params = {}) {
    const id = randomUUID()
    const next = { ...params }
    const headers = this.headers()
    if (this.version === modernVersion) {
      headers['Mcp-Method'] = method
      if (method === 'tools/call') {
        headers['Mcp-Name'] = headerValue(String(params.name))
        Object.assign(headers, mirror)
      }
      next._meta = meta
    }
    return this.response(
      await this.send(signal, { jsonrpc: '2.0', id, method, params: next }, headers),
      id
    )
  }
  async discover(signal: AbortSignal) {
    if (this.options.mode !== 'legacy') {
      const id = randomUUID()
      const answer = await this.send(
        signal,
        { jsonrpc: '2.0', id, method: 'server/discover', params: { _meta: meta } },
        {
          ...this.headers(),
          'MCP-Protocol-Version': modernVersion,
          'Mcp-Method': 'server/discover'
        }
      )
      const rpcError =
        record(answer.value) &&
        record(answer.value.error) &&
        typeof answer.value.error.code === 'number'
          ? answer.value.error.code
          : undefined
      const legacy = [400, 404, 405, 406, 415].includes(answer.status) || rpcError === -32601
      if (rpcError === -32022) throw new ConnectorError(versionFailure)
      if (!legacy || this.options.mode === 'modern' || rpcError === -32020 || rpcError === -32021) {
        const result = this.response(answer, id)
        if (
          !Array.isArray(result.supportedVersions) ||
          !result.supportedVersions.includes(modernVersion)
        )
          throw new ConnectorError(versionFailure)
        if (!record(result.capabilities) || !record(result.capabilities.tools))
          throw new ConnectorError(none)
        this.version = modernVersion
        return
      }
    }
    // Legacy handshake: do not carry the modern probe's headers or a server-supplied session into initialization.
    const id = randomUUID()
    const answer = await this.send(signal, {
      jsonrpc: '2.0',
      id,
      method: 'initialize',
      params: {
        protocolVersion: handshakeVersions[0],
        clientInfo: { name: 'Aibo', version: '1.0' },
        capabilities: {}
      }
    })
    const result = this.response(answer, id)
    const version = handshakeVersions.find((v) => result.protocolVersion === v)
    if (!version) throw new ConnectorError(versionFailure)
    if (!record(result.capabilities) || !record(result.capabilities.tools))
      throw new ConnectorError(none)
    this.version = version
    this.session = answer.session
    const ack = await this.send(signal, { jsonrpc: '2.0', method: 'notifications/initialized' })
    if (ack.status !== 202) throw new ConnectorError(invalid)
  }
  async list(signal: AbortSignal) {
    if (!this.version) throw new ConnectorError(versionFailure)
    const names = new Set<string>()
    const cursors = new Set<string>()
    let cursor: string | undefined
    const tools: StoredTool[] = []
    let skipped = 0,
      size = 0
    do {
      const page = await this.rpc('tools/list', cursor ? { cursor } : {}, signal)
      active(signal)
      if (!Array.isArray(page.tools)) throw new ConnectorError(invalid)
      if (page.tools.length + tools.length + skipped > connectorLimits.tools)
        throw new ConnectorError('한 서버에서 도구 500개까지 읽을 수 있어요.')
      for (const row of page.tools) {
        if (record(row) && typeof row.name === 'string') {
          if (names.has(row.name))
            throw new ConnectorError('같은 이름의 도구가 두 번 나타나 목록을 적용하지 않았어요.')
          names.add(row.name)
        }
        let tool: StoredTool
        try {
          tool = toolFrom(row)
        } catch {
          skipped++
          continue
        }
        size += JSON.stringify(tool).length
        if (size > 1_000_000)
          throw new ConnectorError(
            '도구 목록이 너무 커서 중단했어요. 서버에서 도구 수를 줄여 주세요.'
          )
        tools.push(tool)
      }
      const next = page.nextCursor
      if (next === null || next === undefined) cursor = undefined
      else {
        if (
          typeof next !== 'string' ||
          !next ||
          next.length > 4096 ||
          cursors.has(next) ||
          cursors.size >= 9 ||
          !page.tools.length
        )
          throw new ConnectorError('도구 페이지가 반복되거나 10페이지를 넘어 중단했어요.')
        cursors.add(next)
        cursor = next
      }
    } while (cursor)
    return { tools, skipped, version: this.version }
  }
  async run(
    tool: StoredTool,
    input: Params,
    signal: AbortSignal,
    server: string,
    now: () => number
  ): Promise<ConnectorOutput> {
    let result: Params
    try {
      const headers = this.version === modernVersion ? parameters(tool.input, input) : {}
      result = await this.rpc('tools/call', { name: tool.name, arguments: input }, signal, headers)
    } catch (error) {
      if (error instanceof ConnectorError && [invalidContent, challenge].includes(error.message))
        throw error
      throw new ConnectorError(uncertain)
    }
    const parts: string[] = []
    let omitted = 0
    if (result.content !== undefined && !Array.isArray(result.content))
      throw new ConnectorError(uncertain)
    if (result.structuredContent !== undefined) {
      try {
        inspectJson(result.structuredContent)
      } catch {
        throw new ConnectorError('표시할 수 없는 JSON 응답이에요. 처리 여부는 서버에서 확인하세요.')
      }
    }
    if (Array.isArray(result.content)) {
      for (const part of result.content) {
        if (record(part) && part.type === 'text' && typeof part.text === 'string')
          parts.push(part.text)
        else omitted++
      }
    }
    if (tool.output !== undefined && result.isError !== true) {
      if (result.structuredContent === undefined)
        throw new ConnectorError(
          '서버가 약속한 출력 형식을 받지 못했어요. 처리 결과를 서버에서 확인하세요.'
        )
      try {
        await validate(tool.output, result.structuredContent, signal)
      } catch {
        throw new ConnectorError(
          '응답이 도구의 출력 규칙과 달라 표시하지 않았어요. 처리 여부는 서버에서 확인하세요.'
        )
      }
    }
    if (result.structuredContent !== undefined) {
      const json = JSON.stringify(result.structuredContent, null, 2)
      if (!parts.includes(json)) parts.push(json)
    }
    if (!Array.isArray(result.content) && result.structuredContent === undefined)
      throw new ConnectorError(uncertain)
    const joined = parts.join('\n\n')
    const text = plain(sliceAtCodeUnitLimit(joined, connectorLimits.text), connectorLimits.text)
    return {
      tool: tool.name,
      server,
      at: now(),
      error: result.isError === true,
      text,
      omitted,
      truncated: joined.length > connectorLimits.text
    }
  }
  async disconnect(signal: AbortSignal) {
    if (!this.session) return
    const end = await this.send(signal)
    if (![200, 202, 204].includes(end.status)) throw statusError(end.status)
  }
}
