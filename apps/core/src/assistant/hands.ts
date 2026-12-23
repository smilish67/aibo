import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { fail, type Actor, type Context } from '../contract.ts'
import { operator } from '../desktop/host.ts'
import { PcError, pcOf } from '../desktop/pc.ts'
import { appHands, appTools } from './app-hands.ts'
import type { Observation } from './brain-tools.ts'
import { basis, refused, willing, type Touch, type Turn } from './hand-basis.ts'
import { pageHands, pageTools } from './page-hands.ts'

// Aibo uses the web pages and the programs of the person's own PC, in plain sight and with their word
// where it counts.
export { Touch } from './hand-basis.ts'
export const handTools = {
  ...pageTools,
  ...appTools,
  hand_over: {
    description:
      'Bring a page or a window to the front and let the user do what only they can do: sign in, type a password or code, prove they are human, pay. Waits until they are done and returns it as it is then.',
    args: z.strictObject({
      page: pageTools.use_page.args.shape.page.optional(),
      window: appTools.use_app.args.shape.window.optional(),
      what: z
        .string()
        .trim()
        .min(1)
        .max(120)
        .describe('What they have to do, in one short polite sentence')
    })
  }
} as const
export type HandCall = {
  [K in keyof typeof handTools]: { name: K; args: z.output<(typeof handTools)[K]['args']> }
}[keyof typeof handTools]

/** Which of them there are at this place. A phone or a browser alone has no hands. */
export function handsAt(ctx: Context) {
  const pc = pcOf(ctx)
  return { pages: !!pc, programs: !!pc?.programs }
}
export const missingTools = ({ pages, programs }: ReturnType<typeof handsAt>) =>
  new Set([
    ...(pages ? [] : [...Object.keys(pageTools), 'hand_over']),
    ...(programs ? [] : Object.keys(appTools))
  ])

export type Hands = ReturnType<typeof hands>
/** `undefined` outside the PC app. */
export function hands(ctx: Context) {
  const pc = pcOf(ctx)
  if (!pc) return
  const always = willing(ctx)
  const pages = pageHands(ctx, pc, always)
  const programs = pc.programs ? appHands(ctx, pc, always) : undefined

  // Where Aibo need not ask any more. The person can take each of them back.
  const params = z.object({ workspaceId: Id })
  ctx.app.route({
    method: ['GET', 'DELETE'],
    url: '/api/workspaces/:workspaceId/assistant/hands',
    async handler(req, reply) {
      reply.header('Cache-Control', 'no-store')
      const { workspaceId } = params.parse(req.params)
      const a = await ctx.security.actor(req, workspaceId, true)
      if (!(await operator(ctx.db, a))) fail(403, 'operator_only')
      if (req.method === 'GET') return always.all(a)
      const { site, app } = z
        .strictObject({
          site: z.string().min(1).max(253).optional(),
          app: z.string().min(1).max(400).optional()
        })
        .parse(req.body)
      return always.allow(a, { site, app: app ? { id: app, name: '' } : undefined }, false)
    }
  })

  /** One request of the person, and what Aibo has in hand for it. */
  function begin(turn: Turn) {
    const { a, p, signal } = turn
    const common = basis(turn)
    const page = pages.begin(turn, common)
    const app = programs?.begin(turn, common)
    async function use(call: HandCall): Promise<Observation> {
      if (!(await operator(ctx.db, a))) return refused('Only the owner of this PC.')
      const inApp = 'window' in call.args || call.name === 'look_at_app'
      if (call.name === 'hand_over' && !!call.args.page === !!call.args.window)
        return refused('Give either page or window.')
      if (inApp && !app) return refused('This PC does not let you into its programs.')
      if (!inApp && !p) return refused('A web page needs an open project.')
      await ctx.security.guard(a, {
        tier: 1,
        ...(p ? { projectId: p } : {}),
        action: inApp ? 'desktop.app' : 'browser.tab',
        label: inApp ? tr('Use programs on this PC') : tr('Use web pages on this PC')
      })
      const { reasons } = inApp ? app! : page
      try {
        if (!inApp) await page.ready
        switch (call.name) {
          case 'look_at_page':
            return await page.reads(call.args)
          case 'use_page':
            return await page.uses(call.args)
          case 'look_at_app':
            return await app!.reads(call.args)
          case 'use_app':
            return await app!.uses(call.args)
          case 'hand_over':
            return call.args.window
              ? await app!.handsOver(call.args.window, call.args.what)
              : await page.handsOver(call.args.page!, call.args.what)
        }
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof PcError)) throw error
        const { message } = error
        return refused(
          message === 'closed'
            ? inApp
              ? 'The window was closed.'
              : 'The page was closed.'
            : (reasons[message] ?? 'This did not work (' + message + ').')
        )
      }
    }
    return {
      use,
      /** The person goes on with it themself, from their phone, or wants it in front of them. */
      async touch(step: Touch) {
        const inHand = common.current()
        if (!inHand) throw new PcError('closed')
        return inHand.touch(step)
      },
      /** How it looks, for whoever does not have it in front of them. */
      async sight(width: number) {
        const seen = await common
          .current()
          ?.sight(width)
          .catch(() => undefined)
        return seen && { image: Buffer.from(seen.data, 'base64'), at: seen.at }
      },
      async finish() {
        common.puts()
        await Promise.all([page.finish(), app?.finish()])
      }
    }
  }
  return { begin, now: (a: Actor, p: string) => pages.now(a, p) }
}
export type HandTurn = ReturnType<NonNullable<Hands>['begin']>
