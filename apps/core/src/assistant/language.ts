import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { readPreference, replacePreference } from './preferences.ts'

export const Speaking = z.strictObject({
  language: z.enum(['ko', 'ja', 'en']),
  subtitles: z.enum(['both', 'korean', 'original', 'off'])
})
export type Speaking = z.infer<typeof Speaking>
const stored = Speaking.extend({ scope: z.string() })
export const defaults: Speaking = { language: 'ko', subtitles: 'both' }

// The language belongs to a character, not to the app. Switching characters
// switches the voice people know them by.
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
  return { scope, path: join(dir, scope + '.json'), handle }
}
export async function speaking(ctx: Context, a: Actor): Promise<Speaking> {
  const { scope, path } = await place(ctx, a)
  const saved = await readPreference(path, scope, stored).catch(() => undefined)
  return saved ? { language: saved.language, subtitles: saved.subtitles } : defaults
}
export function installLanguage(ctx: Context) {
  const url = '/api/workspaces/:workspaceId/assistant/speaking'
  ctx.app.route({
    method: ['GET', 'PUT'],
    url,
    async handler(req) {
      const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
      const a = await ctx.security.actor(req, workspaceId, true)
      if (a.role === 'guest') fail(403, 'forbidden')
      if (req.method === 'PUT') {
        const { scope, path } = await place(ctx, a)
        await replacePreference(path, { ...Speaking.parse(req.body), scope })
      }
      const { handle } = await place(ctx, a)
      return { ...(await speaking(ctx, a)), character: handle }
    }
  })
}
