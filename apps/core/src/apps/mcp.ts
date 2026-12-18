import { z } from 'zod'
import { Id } from '@aibo/protocol'
import type { Context } from '../contract.ts'
import { callTool, list } from './runtime.ts'
import { tools } from './worker.ts'

const packet = z.strictObject({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.int()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional()
})
const argumentsSchema = z.strictObject({
  name: z.string(),
  arguments: z.strictObject({}).optional(),
  _meta: z.record(z.string(), z.unknown()).optional()
})

// Stateless request/response transport. Authentication and Origin checks are shared with Core.
export function installMcp(ctx: Context, path: string) {
  ctx.app.post(path, async (req, reply) => {
    const { workspaceId, id: appId } = z.object({ workspaceId: Id, id: Id.optional() }).parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId)
    const parsed = packet.safeParse(req.body)
    const envelope = { jsonrpc: '2.0', id: parsed.success ? (parsed.data.id ?? null) : null }
    const error = (code: number, message: string) => ({ ...envelope, error: { code, message } })
    if (!parsed.success) return error(-32600, 'Invalid Request')
    const { method, id, params } = parsed.data
    if (id === undefined) return reply.code(202).send()
    const ok = (result: unknown) => ({ ...envelope, result })
    if (method === 'initialize')
      return ok({
        protocolVersion: '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'aibo-apps', version: '1.0.0' }
      })
    if (method === 'ping') return ok({})
    if (method !== 'tools/list' && method !== 'tools/call') return error(-32601, 'Method not found')
    const available = (await list(ctx.db, workspaceId)).filter(
      (app) => app.enabled && (!appId || appId === app.id)
    )
    const visible = available.flatMap((app) =>
      app.manifest.mcpTools
        .filter((t) => actor.role !== 'guest' || tools.get(t.name)?.tier === 0)
        .map((t) => ({ appId: app.id, tool: t }))
    )
    if (method === 'tools/list')
      return ok({
        tools: visible.map(({ tool }) => ({
          ...tool,
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          annotations: {
            readOnlyHint: tools.get(tool.name)?.tier === 0,
            destructiveHint: false,
            openWorldHint: false
          }
        }))
      })
    const call = argumentsSchema.safeParse(params)
    if (!call.success) return error(-32602, 'Invalid params')
    const target = visible.find(({ tool }) => tool.name === call.data.name)
    if (!target) return error(-32602, 'Unknown tool')
    const data = await callTool(ctx, actor, target.appId, call.data.name)
    return ok({
      content: [{ type: 'text', text: JSON.stringify(data) }],
      structuredContent: data,
      isError: false
    })
  })
}
