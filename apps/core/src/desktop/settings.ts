import { z } from 'zod'
import { DesktopSettings } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { defaultModel } from '../agents/choice.ts'
import { machines, type Machine } from './host.ts'

// What the owner of a PC chose: which agent is Aibo, which one works in a session, and where.

export const agentSettings = z.strictObject({
  common: DesktopSettings,
  profiles: z.record(z.string(), DesktopSettings.shape.brain).default({})
})
export async function load(ctx: Context, a: Actor) {
  const row = await ctx.db.one<{ value_json: string }>(
    sql`SELECT value_json FROM desktop_preferences WHERE workspace_id=${a.workspaceId} AND user_id=${a.user.id}`
  )
  return row ? agentSettings.parse(JSON.parse(row.value_json)) : undefined
}
async function active(ctx: Context, a: Actor) {
  const row = await ctx.db.one<{ handle: string }>(
    sql`SELECT handle FROM characters WHERE workspace_id=${a.workspaceId} AND is_active=1`
  )
  return row?.handle ?? 'amadeus'
}
// AGY where it is, otherwise Codex with whatever model it takes by itself.
function defaults(hosts: Machine[]): DesktopSettings {
  const withAgy = hosts.find((m) => m.agents.includes('agy'))
  const home = withAgy ?? hosts.find((m) => m.agents.includes('codex'))
  const agent = withAgy ? 'agy' : home ? 'codex' : undefined
  const model = withAgy ? defaultModel : undefined
  return DesktopSettings.parse({
    brain: { agent: agent ?? 'off', host: home?.id ?? 'local', model },
    preferredHost: home?.id ?? 'local',
    session: agent ? { agent, model } : { agent: 'shell' }
  })
}
export async function settings(ctx: Context, a: Actor, hosts?: Machine[]) {
  const stored = await load(ctx, a)
  const name = await active(ctx, a)
  const common = stored?.common ?? defaults(hosts ?? (await machines()))
  const brain = stored && Object.hasOwn(stored.profiles, name) ? stored.profiles[name] : common.brain
  return { current: { ...common, brain }, stored, name }
}
/** Which agents can work in a folder of that machine, and the one the person usually takes. */
export async function agentsFor(ctx: Context, a: Actor, host: string) {
  const hosts = await machines()
  const agents = hosts.find((m) => m.id === host)?.agents ?? []
  const { session } = (await settings(ctx, a, hosts)).current
  const usual =
    session.agent !== 'shell' && agents.includes(session.agent)
      ? { agent: session.agent, model: session.model }
      : agents.includes('agy')
        ? { agent: 'agy' as const, model: defaultModel }
        : agents[0] && { agent: agents[0], model: undefined }
  return { agents, usual }
}
