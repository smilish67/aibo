import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { fail, type Actor, type Context } from '../contract.ts'
import { Obstacle } from '../desktop/copies.ts'
import type { InFront } from '../work/common.ts'
import { seat, type Emit } from './progress.ts'

/** One change to things of the same kind, and how it is taken back. */
export type Change = { what: string; ids: string[]; verb: string; back: () => Promise<unknown> }
type Kept = {
  id: string
  /** How Aibo refers to it. */
  n: number
  owner: string
  scope: string
  /** Where it was asked for, when others read along there. */
  among?: string
  changes: Change[]
  at: number
  /** The person took it back: with a button, or `said` so. */
  undone?: (summary: string, said?: true) => unknown
  /** It is taken back, whoever did it and however. */
  gone?: () => void
}
type Begun = Pick<Kept, 'scope' | 'undone' | 'gone'> & { emit?: Emit }

/** Every step goes back that can, latest first. What could not is said at the end. */
export async function backwards(steps: (() => Promise<unknown>)[]) {
  let failed: unknown
  for (const step of steps.splice(0).reverse()) await step().catch((error) => (failed ??= error))
  if (failed) throw failed
}

const owner = (a: Actor) => JSON.stringify([a.workspaceId, a.user.id, seat(a)])
const minute = 60000

/** 이슈 3개, 카드 1개를 바꿨어요 */
function summary(changes: Change[]) {
  const things = new Map<string, Set<string>>()
  for (const { what, ids } of changes) things.set(what, new Set([...(things.get(what) ?? []), ...ids]))
  const verbs = new Set(changes.map((c) => c.verb))
  return tr('{note} {value}', {
    value: [...things].map(([what, ids]) => tr('{size} × {what}', { what, size: ids.size })).join(', '),
    note: verbs.size === 1 ? changes[0].verb : tr('changed§issue')
  })
}

// Aibo does what it is asked without asking back. So whatever it changed goes back with one tap,
// or with a word: everything of one request at once, latest first.
export function installUndo(ctx: Context) {
  const kept: Kept[] = []
  let count = 0
  const age = ({ at }: Kept) => Math.floor((Date.now() - at) / minute)
  // In front of others it can only be about what was asked for in front of them.
  function of(a: InFront, scope?: string) {
    for (const old of kept.filter((k) => age(k) >= 60)) kept.splice(kept.indexOf(old), 1)
    return kept.filter(
      (k) => k.owner === owner(a) && (!scope || k.scope === scope) && (!a.among || k.among === a.among)
    )
  }
  async function back(entry: Kept) {
    kept.splice(kept.indexOf(entry), 1)
    let left = 0
    let why: Obstacle | undefined
    const stuck: Change[] = []
    for (const change of [...entry.changes].reverse())
      await change.back().catch((error) => {
        ctx.app.log.warn({ code: error?.code }, 'Could not take a change back')
        if (!(error instanceof Obstacle)) return void left++
        stuck.unshift(change)
        why ??= error
      })
    const over = entry.changes.filter((change) => !stuck.includes(change))
    // Nothing of these was touched, so they can go back once what stood in the way is gone.
    if (stuck.length) {
      entry.changes = stuck
      kept.push(entry)
      kept.sort((one, other) => one.n - other.n)
    }
    if (over.length) entry.gone?.()
    return { text: over.length ? summary(over) : '', left, why }
  }
  ctx.app.post('/api/workspaces/:workspaceId/assistant/undo/:id', async (req, reply) => {
    const { workspaceId, id } = z.object({ workspaceId: Id, id: z.uuid() }).parse(req.params)
    const a = await ctx.security.actor(req, workspaceId, true)
    const entry = of(a).find((k) => k.id === id) ?? fail(410, 'undo_unavailable')
    const { text, left, why } = await back(entry)
    if (text) await entry.undone?.(text)
    if (why) throw why
    if (left) fail(409, 'undo_incomplete')
    return reply.code(204).send()
  })
  return {
    /** Collects what one request changes. The person sees the way back at once. What comes after it
     * was taken back is a change of its own. */
    begin(a: InFront, { emit, ...about }: Begun) {
      let entry: Kept | undefined
      return (change: Change) => {
        if (!change.ids.length) return
        if (!entry || !kept.includes(entry)) {
          const by = { owner: owner(a), among: a.among, at: Date.now() }
          entry = { id: randomUUID(), n: ++count, changes: [], ...by, ...about }
          kept.push(entry)
          const own = kept.filter((k) => k.owner === by.owner)
          if (own.length > 100) kept.splice(kept.indexOf(own[0]), 1)
        }
        entry.changes.push(change)
        emit?.({ type: 'undo', id: entry.id, text: summary(entry.changes) })
      }
    },
    /** What a conversation can still take back, for Aibo to know. */
    list: (a: InFront, scope: string) =>
      of(a, scope)
        .slice(-5)
        .map((k) => ({ n: k.n, did: summary(k.changes), minutes_ago: age(k) })),
    /** At a word of the person. Without a number only what was done just now is meant. */
    async take(a: InFront, scope: string, n?: number) {
      const entry = of(a, scope).findLast((k) => (n === undefined ? age(k) < 10 : k.n === n))
      const taken = entry && (await back(entry))
      if (taken?.text) await entry?.undone?.(taken.text, true)
      return taken
    },
    /** One of them, while this person can take it back from where they are. */
    find(a: Actor, id: string) {
      const entry = of(a).find((k) => k.id === id)
      return entry && { id, text: summary(entry.changes), back: () => back(entry) }
    }
  }
}
export type Undo = ReturnType<typeof installUndo>
