import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { embedded, operator } from '../desktop/host.ts'
import { settings } from '../desktop/settings.ts'
import { lifeOf } from '../life.ts'
import { askBrain, engineOf } from './choice.ts'
import { connection } from './connection.ts'
import type { Engine } from './way.ts'

// Who is Aibo for somebody, and how the app itself asks it one question. Whatever needs a model goes
// through here, so that nothing works with one agent only.

/** On a PC what its owner chose, on a server the model that is set for it. Nothing when there is none. */
export async function engineFor(ctx: Context, a: Actor): Promise<Engine | undefined> {
  const data = ctx.dataRoot
  if (!embedded()) return connection() && { agent: 'endpoint', host: '', model: '', data }
  if (await operator(ctx.db, a)) return engineOf(data, (await settings(ctx, a)).current.brain)
}

/** The character the workspace talks to. */
export function activeCharacter(ctx: Context, a: Actor) {
  return ctx.db.one<{ id: string; name: string; persona_prompt: string }>(
    sql`SELECT id,name,persona_prompt FROM characters WHERE workspace_id=${a.workspaceId} AND is_active=1`
  )
}

type Asking = {
  signal?: AbortSignal
  /** How many milliseconds the answer may take. */
  most?: number
}
/** One answer to one question. It can do nothing but answer, and it ends with the app. */
export async function askAibo(ctx: Context, a: Actor, prompt: string, { signal, most }: Asking = {}) {
  const engine = await engineFor(ctx, a)
  if (!engine) return
  const ends = [lifeOf(ctx), signal].filter((end) => !!end)
  return askBrain(engine, prompt, ends.length ? AbortSignal.any(ends) : undefined, most)
}
