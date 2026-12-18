import { z } from 'zod'
import { Id } from '@aibo/protocol'
import type { Context } from '../contract.ts'
import { bodyLimit, callTool, list } from './runtime.ts'
import type { Registry } from './registry.ts'

const packet = z.strictObject({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string().max(256), z.int()]).optional(),
  method: z.string().max(128),
  params: z.record(z.string(), z.unknown()).optional()
})
const argumentsSchema = z.strictObject({
  name: z.string().max(64),
  arguments: z.strictObject({}).optional(),
  _meta: z.record(z.string(), z.unknown()).optional()
})

// Stateless request/response transport. Authentication and Origin checks are shared with Core.
export function installMcp(registry: Registry, ctx: Context, path: string) {
  ctx.app.post(path, { bodyLimit }, async (req, reply) => {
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
    const available = (await list(registry, ctx.db, workspaceId, { appId })).filter((app) => app.enabled)
    const visible = available.flatMap((app) => {
      const { tools } = registry.resolve(app.manifest)
      return app.manifest.mcpTools
        .map((tool) => ({ appId: app.id, tool, tier: tools.get(tool.name)!.tier }))
        .filter(({ tier }) => actor.role !== 'guest' || tier === 0)
    })
    if (method === 'tools/list')
      return ok({
        tools: visible.map(({ tool, tier }) => ({
          ...tool,
          inputSchema: { type: 'object', properties: {}, additionalProperties: false },
          annotations: {
            readOnlyHint: tier === 0,
            destructiveHint: false,
            openWorldHint: false
          }
        }))
      })
    const call = argumentsSchema.safeParse(params)
    if (!call.success) return error(-32602, 'Invalid params')
    const target = visible.find(({ tool }) => tool.name === call.data.name)
    if (!target) return error(-32602, 'Unknown tool')
    const data = await callTool(registry, ctx, actor, target.appId, call.data.name)
    return ok({
      content: [{ type: 'text', text: JSON.stringify(data) }],
      structuredContent: data,
      isError: false
    })
  })
}
