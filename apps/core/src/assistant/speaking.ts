import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { language, type Language } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { readPreference, replacePreference } from './preferences.ts'

export const Spoken = z.enum(['en', 'ko', 'ja', 'zh'])
// The app was only in Korean once, and called the subtitles so.
export const Styles = z.enum(['both', 'translated', 'original', 'off'])
const Subtitles = z.preprocess((value) => (value === 'korean' ? 'translated' : value), Styles)
const Speaking = z.strictObject({ language: Spoken, subtitles: Subtitles })
export type Speaking = z.infer<typeof Speaking>
const stored = z.object({
  scope: z.string(),
  /** Only when somebody chose another language than she would speak by herself. */
  speaks: Spoken.optional(),
  /** From the time when the app was only in Korean. */
  language: Spoken.optional(),
  subtitles: Subtitles
})

// The language belongs to a character, not to the app. Switching characters
// switches the voice people know them by. Amadeus is Makise Kurisu, who speaks
// Japanese. Everyone else speaks what the app does, until somebody sets it.
const born: { [handle: string]: Language } = { amadeus: 'ja' }
async function place(ctx: Context, a: Actor) {
  const row = await ctx.db.one<{ handle: string }>(
    sql`SELECT handle FROM characters WHERE workspace_id=${a.workspaceId} AND is_active=1`
  )
  const handle = row?.handle ?? 'amadeus'
  const scope = createHash('sha256')
    .update(JSON.stringify([a.workspaceId, a.user.id, handle]))
    .digest('hex')
  const dir = join(resolve(ctx.dataRoot), 'speaking')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  return { scope, path: join(dir, scope + '.json'), handle, own: row && born[row.handle] }
}
export async function speaking(ctx: Context, a: Actor): Promise<Speaking> {
  const { scope, path, own } = await place(ctx, a)
  const saved = await readPreference(path, scope, stored).catch(() => undefined)
  const set = saved?.speaks ?? (saved?.language === 'ko' ? undefined : saved?.language)
  return { language: set ?? own ?? language(), subtitles: saved?.subtitles ?? 'both' }
}
/** With the language the app is about to have, when that changes as well. */
export async function speakLike(ctx: Context, a: Actor, change: Partial<Speaking>, app = language()) {
  const { scope, path, own } = await place(ctx, a)
  const { language: speaks, subtitles } = { ...(await speaking(ctx, a)), ...change }
  await replacePreference(path, {
    scope,
    subtitles,
    ...(speaks === (own ?? app) ? {} : { speaks })
  })
}
export function installSpeaking(ctx: Context) {
  const url = '/api/workspaces/:workspaceId/assistant/speaking'
  ctx.app.route({
    method: ['GET', 'PUT'],
    url,
    async handler(req) {
      const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
      const a = await ctx.security.actor(req, workspaceId, true)
      if (a.role === 'guest') fail(403, 'forbidden')
      if (req.method === 'PUT') await speakLike(ctx, a, Speaking.parse(req.body))
      const { handle } = await place(ctx, a)
      return { ...(await speaking(ctx, a)), character: handle }
    }
  })
}
