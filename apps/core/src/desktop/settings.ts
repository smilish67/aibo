import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { DesktopSettings } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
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
  const host = home?.id ?? 'local'
  const choice = withAgy ? { agent: 'agy', model: defaultModel } : home && { agent: 'codex' }
  return DesktopSettings.parse({
    brain: { agent: 'off', ...choice, host },
    session: choice ?? { agent: 'shell' },
    preferredHost: host
  })
}
export async function settings(ctx: Context, a: Actor, hosts?: Machine[]) {
  const stored = await load(ctx, a)
  const name = await active(ctx, a)
  // As long as no agent was ever connected, it goes by what is found on this PC.
  const connected = !!stored && Object.keys(stored.profiles).length > 0
  const found = connected ? undefined : defaults(hosts ?? (await machines()))
  const common = found
    ? {
        ...(stored?.common ?? found),
        brain: found.brain,
        session: found.session,
        preferredHost: found.preferredHost
      }
    : stored!.common
  const own = stored && Object.hasOwn(stored.profiles, name) ? stored.profiles[name] : undefined
  return { current: { ...common, brain: own ?? common.brain }, stored, name, connected }
}
async function store(ctx: Context, a: Actor, value: z.infer<typeof agentSettings>) {
  await ctx.db.rows(sql`INSERT INTO desktop_preferences(workspace_id,user_id,value_json)
    VALUES(${a.workspaceId},${a.user.id},${JSON.stringify(agentSettings.parse(value))})
    ON CONFLICT(workspace_id,user_id) DO UPDATE SET value_json=excluded.value_json`)
}
/** The first agent that is found becomes Aibo, and stays it. One that is installed later doesn't take
 * its place unasked: what the person says would go to another service all of a sudden. */
export async function connectFound(ctx: Context, a: Actor, hosts: Machine[]) {
  const { current, name, connected } = await settings(ctx, a, hosts)
  if (!connected && current.brain.agent !== 'off')
    await store(ctx, a, { common: current, profiles: { [name]: current.brain } })
}
/** Keeps what the person chose for the character they talk to. */
export async function choose(ctx: Context, a: Actor, next: DesktopSettings, character: string) {
  const { current, stored, name } = await settings(ctx, a)
  if (name !== character) fail(409, 'character_changed')
  const changed = !isDeepStrictEqual(next.brain, current.brain)
  const own = changed || (stored && Object.hasOwn(stored.profiles, name))
  await store(ctx, a, {
    // A character nobody chose an agent for yet takes the one that was chosen last.
    common: { ...next, brain: changed ? next.brain : (stored?.common.brain ?? next.brain) },
    profiles: { ...stored?.profiles, ...(own ? { [name]: next.brain } : {}) }
  })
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
