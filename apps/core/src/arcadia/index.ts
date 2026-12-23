import { Id } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { fail, type Module } from '../contract.ts'
import { everyMinute } from '../apps/clock.ts'
import { home, readWiki, setWiki } from './files.ts'
import { embedded } from '../desktop/host.ts'
import { installNights } from './nights.ts'
import { context, decide, lock, notes, questions, record, runDreaming, scopeOf } from './memory.ts'

const base = '/api/workspaces/:workspaceId/arcadia'
const params = z.object({ workspaceId: Id })
const room = params.extend({ roomId: Id })

export const installArcadia: Module = async (ctx) => {
  const { app, db } = ctx
  ctx.hooks.transcript = (actor, sessionId, turn) => record(ctx, actor, sessionId, turn)
  ctx.hooks.context = (actor) => context(ctx, actor)
  // On its owner's PC Aibo keeps a real memory. A shared server counts repeated requests.
  if (embedded()) installNights(ctx)
  else everyMinute(app, 'arcadia', (now) => runDreaming(ctx, now))
  app.get(base + '/notes', async (req) => {
    const { workspaceId } = params.parse(req.params)
    const { projectId } = z.object({ projectId: Id.optional() }).parse(req.query)
    const actor = await ctx.security.actor(req, workspaceId, true, projectId)
    return (await notes(db, scopeOf(actor), projectId)).reverse()
  })
  app.get(base + '/index', async (req) => {
    const { workspaceId } = params.parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, true)
    return { contentMd: await context(ctx, actor) }
  })
  app.get(base + '/questions', async (req) => {
    const { workspaceId } = params.parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, true)
    return questions(db, scopeOf(actor))
  })
  app.post(base + '/questions/:id', async (req) => {
    const { workspaceId, id } = params.extend({ id: Id }).parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, true)
    const { decision } = z.strictObject({ decision: z.enum(['accept', 'dismiss']) }).parse(req.body)
    return decide(ctx, actor, id, decision)
  })
  app.put(base + '/wiki/:roomId', async (req) => {
    const { workspaceId, roomId } = room.parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, true)
    const { enabled } = z.strictObject({ enabled: z.boolean() }).parse(req.body)
    await ctx.security.guard(actor, {
      tier: 1,
      action: 'arcadia.wiki',
      label: tr('Change how the wiki may be read')
    })
    const scope = scopeOf(actor)
    await db.transaction(async (tx) => {
      await lock(tx, scope, true)
      try {
        await setWiki(await home(ctx.dataRoot, scope), roomId, enabled)
      } catch {
        fail(404, 'wiki_unavailable')
      }
    })
    return { enabled }
  })
  app.get(base + '/wiki/:roomId/:name', async (req) => {
    const { workspaceId, roomId, name } = room.extend({ name: Id }).parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, true)
    try {
      return { contentMd: await readWiki(await home(ctx.dataRoot, scopeOf(actor)), roomId, name) }
    } catch {
      fail(404, 'wiki_unavailable')
    }
  })
}
