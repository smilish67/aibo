import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { tr } from '@aibo/words'
import type { Actor, Context } from '../contract.ts'
import { PcError } from '../desktop/pc.ts'
import { digest } from '../security/identity.ts'
import type { Ask } from './asks.ts'
import type { Observation } from './turn.ts'
import type { Handed } from './materials.ts'
import { preferencePath, replacePreference } from './preferences.ts'
import type { Emit } from './progress.ts'
import type { Work } from './works.ts'

// What Aibo's hand on web pages (page-hands.ts) and in other programs (app-hands.ts) have in common.

export const on = z.number().int().min(1).describe('The number in brackets')
/** What a step says, whatever it is done on. */
export const saying = {
  on: on.optional(),
  text: z
    .string()
    .max(20000)
    .optional()
    .describe('type: what to write. choose: the words of the option. wait: words that should appear'),
  enter: z.boolean().optional().describe('type: press Enter afterwards'),
  add: z.boolean().optional().describe('type: write after what is there instead of replacing it'),
  key: z.string().min(1).max(40).optional().describe('key: Enter, Escape, ArrowDown, Control+S'),
  times: z.number().int().min(1).max(40).optional(),
  to: z.enum(['up', 'down', 'top', 'bottom']).optional().describe('scroll'),
  onto: on.optional().describe('drag: the number to drop it on'),
  seconds: z.number().min(0.2).max(20).optional().describe('wait'),
  x: z.number().min(0).max(1000).optional(),
  y: z
    .number()
    .min(0)
    .max(1000)
    .optional()
    .describe(
      'click: a place on the picture you saw, in thousandths of its width and height. Only for things without a number'
    ),
  final: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe(
      'Only for a step that sends, books, orders, pays, publishes, deletes or cannot be taken back otherwise: exactly what it does, with what, when, to whom and for how much. The user decides by it. A short phrase in the language of the app, such as Order the notebook for $1,290 or 노트북을 1,290,000원에 주문하기'
    )
}
export const reading = {
  find: z.string().trim().min(1).max(200).optional().describe('Only the lines around these words'),
  part: z.number().int().min(1).max(40).optional().describe('Go on reading a long one'),
  picture: z
    .boolean()
    .optional()
    .describe('Also see it with your own eyes: for layout, charts, maps, pictures')
}

/** What the person does themself, on the picture of it on their phone. */
const spot = { x: z.number().min(0).max(1000), y: z.number().min(0).max(1000) }
const far = z.number().min(-4000).max(4000)
export const Touch = z.discriminatedUnion('do', [
  /** They go on with it there, in a place of this size. */
  z.strictObject({
    do: z.literal('take'),
    width: z.number().int().min(240).max(1400),
    height: z.number().int().min(240).max(1400)
  }),
  z.strictObject({ do: z.literal('give') }),
  /** They sit at the PC and want it in front of them. */
  z.strictObject({ do: z.literal('show') }),
  z.strictObject({ do: z.literal('tap'), ...spot }),
  z.strictObject({ do: z.literal('scroll'), ...spot, dx: far, dy: far }),
  z.strictObject({ do: z.literal('type'), text: z.string().max(20000), add: z.boolean().optional() }),
  z.strictObject({ do: z.literal('choose'), text: z.string().max(1000) }),
  z.strictObject({ do: z.literal('key'), key: z.enum(['Enter', 'Backspace', 'Tab', 'Escape']) }),
  z.strictObject({ do: z.literal('back') }),
  z.strictObject({ do: z.literal('answer'), yes: z.boolean(), words: z.string().max(2000).optional() })
])
export type Touch = z.output<typeof Touch>
export type Picture = {
  data: string
  /** Where the hand is on it, in thousandths of its width and height. */
  at?: { x: number; y: number }
}
/** What the hand is at just now, for whoever looks on or goes on with it themself. */
type InHand = {
  touch: (step: Touch) => Promise<object | void>
  sight: (width: number) => Promise<Picture | undefined>
}
export type Turn = {
  a: Actor
  p: string
  id: string
  name: string
  work: Work
  ask: Ask
  emit?: Emit
  signal: AbortSignal
  want: (picture: Handed) => void
}

const most = 16000
/** The lines of a page or a window, only so many at a time. */
export function content(
  lines: string[],
  { find, part = 1 }: { find?: string; part?: number } = {},
  on = 'on the page'
) {
  if (find) {
    const wanted = find.toLowerCase()
    const near = new Set<number>()
    lines.forEach((line, i) => {
      if (line.toLowerCase().includes(wanted))
        for (let n = Math.max(0, i - 3); n <= Math.min(lines.length - 1, i + 6); n++) near.add(n)
    })
    if (!near.size) return `These words are not ${on} (${lines.length} lines).`
    const rows: string[] = []
    let before = -1
    for (const n of near) {
      if (n > before + 1) rows.push('…')
      rows.push(lines[n])
      before = n
    }
    return rows.join('\n').slice(0, most)
  }
  const parts: string[] = ['']
  for (const line of lines) {
    const row = line.slice(0, 2000) + '\n'
    if (parts.at(-1)!.length + row.length > most) parts.push('')
    parts[parts.length - 1] += row
  }
  const shown = parts[part - 1]
  if (shown === undefined) return `There are only ${parts.length} parts.`
  return (
    shown +
    (parts.length > 1
      ? `[part ${part} of ${parts.length}. ${part < parts.length ? `Go on with part ${part + 1}, or look for words with find.` : 'The end.'}]`
      : '')
  )
}
export const refused = (message: string, text?: string): Observation => ({
  status: 'refused',
  message,
  ...(text === undefined ? {} : { text })
})
/** What a step cannot do without. */
export function lacks<S extends { do: string; on?: number; x?: number; y?: number }>(
  step: S,
  needs: Record<string, (keyof S)[]>,
  points = ['click']
) {
  const missing = (needs[step.do] ?? []).filter((name) => step[name] === undefined).map(String)
  if (
    points.includes(step.do) &&
    step.on === undefined &&
    (step.x === undefined || step.y === undefined)
  )
    missing.push('on')
  return missing
}
export const quoted = (text = '') => {
  const plain = text.replace(/\s+/g, ' ').trim()
  return plain.length > 40 ? plain.slice(0, 39) + '…' : plain
}

// --- Where Aibo may always act for the person --------------------------------------------------------
export type Program = { id: string; name: string }
const Allowed = z.object({
  scope: z.string(),
  sites: z.array(z.string().max(253)).max(500),
  apps: z
    .array(z.object({ id: z.string().max(400), name: z.string().max(200) }))
    .max(500)
    .default([])
})
export function willing(ctx: Context) {
  const owner = (a: Actor) => digest(JSON.stringify([a.workspaceId, a.user.id]))
  async function all(a: Actor): Promise<{ sites: string[]; apps: Program[] }> {
    const scope = owner(a)
    const text = await readFile(await preferencePath(ctx, 'hands', scope), 'utf8').catch(() => '')
    const known = text ? Allowed.parse(JSON.parse(text)) : undefined
    return known?.scope === scope ? { sites: known.sites, apps: known.apps } : { sites: [], apps: [] }
  }
  async function allow(a: Actor, what: { site?: string; app?: Program }, on: boolean) {
    const { sites, apps } = await all(a)
    const next = {
      sites: what.site ? sites.filter((name) => name !== what.site) : sites,
      apps: what.app ? apps.filter(({ id }) => id !== what.app!.id) : apps
    }
    if (on && what.site) next.sites = [...next.sites, what.site].slice(-500)
    if (on && what.app) next.apps = [...next.apps, what.app].slice(-500)
    const scope = owner(a)
    await replacePreference(await preferencePath(ctx, 'hands', scope), { scope, ...next })
    return next
  }
  return { all, allow }
}
export type Willing = ReturnType<typeof willing>

type Outcome = {
  said: string
  /** The rest cannot follow. */
  stop?: boolean
  /** It did not go wrong all the same. */
  fine?: boolean
  /** It asks something, which the next step may answer already. */
  asks?: boolean
}
/** One request of the person: whom to ask, what is in hand, and what was read for it. */
export function basis(turn: Turn) {
  const { a, emit, signal } = turn
  let current: InHand | undefined
  let shown: unknown
  let count = 0
  async function choose(
    title: string,
    detail: string,
    options: Record<string, string>,
    kind: 'permission' | 'question' = 'permission',
    self = false
  ) {
    const answer = await turn.ask(
      a,
      {
        kind,
        title,
        detail,
        ...(self ? { self } : {}),
        options: Object.entries(options).map(([id, label]) => ({ id, label }))
      },
      emit,
      signal
    )
    return answer
  }
  const permit = async (title: string, detail: string, yes = tr('Do it')) =>
    (await choose(title, detail, { yes, no: tr("Don't") })) === 'yes'
  return {
    /** Whose private words were read for this request. What they said must not leave unseen. */
    read: new Set<string>(),
    next: () => turn.id + '-' + ++count,
    permit,
    /** Whether Aibo may act for the person there at all: this once, always, or not. */
    async whether(name: string, detail: string) {
      const options = { once: tr('Just this once'), always: tr('Always fine'), no: tr('No') }
      const answer = await choose(tr('May I use {name} for you?', { name }), detail, options)
      return answer === 'always' ? 'always' : answer === 'once' ? 'once' : 'no'
    },
    /** The person is at it themself. Waits until they say how to go on. */
    async yields(where: string) {
      const answer = await choose(
        tr("I'll wait while you do it yourself"),
        where,
        { 'go on': tr('Please go on'), stop: tr("I'll do the rest") },
        'question',
        true
      )
      return answer && answer !== 'stop' ? answer : undefined
    },
    /** Something only they can do. Waits until they have done it. */
    async leaves(what: string, where: string) {
      const options = { done: tr('Done§said'), no: tr('No, leave it') }
      const answer = await choose(what, where, options, 'question', true)
      return answer && answer !== 'no' ? answer : undefined
    },
    show(what: unknown, title: string, hand: InHand, tabId?: string) {
      current = hand
      if (shown === what) return
      shown = what
      emit?.({ type: 'hand', on: true, title, ...(tabId ? { tabId } : {}) })
    },
    puts() {
      if (current) emit?.({ type: 'hand', on: false })
      current = shown = undefined
    },
    current: () => current,
    see(name: string, image: Picture) {
      turn.want({
        card: 'page-' + randomUUID(),
        name,
        type: 'image/jpeg',
        data: Buffer.from(image.data, 'base64')
      })
    },
    /** Runs steps in their order and stops at the first that does not work. */
    async follow<S extends { do: string }>(
      steps: S[],
      {
        does,
        label,
        closed,
        yields,
        reasons,
        thing
      }: {
        does: (step: S, id: string) => Promise<Outcome>
        label: () => string
        closed: () => boolean
        yields: () => Promise<string | undefined>
        reasons: Record<string, string>
        thing: string
      }
    ): Promise<{ over: Observation } | { over?: undefined; report: string[]; trouble: boolean }> {
      const report: string[] = []
      let trouble = false
      for (const [n, step] of steps.entries()) {
        signal.throwIfAborted()
        const id = this.next()
        let outcome: Outcome
        try {
          outcome = await does(step, id)
        } catch (error) {
          signal.throwIfAborted()
          if (!(error instanceof PcError)) throw error
          turn.work.step({ id, kind: 'hand', label: label(), done: true, failed: true })
          if (error.message === 'closed' || closed())
            return { over: refused(`The user closed this ${thing}. Do not open it again.`) }
          if (error.message === 'taken') {
            const go = await yields()
            signal.throwIfAborted()
            if (!go) return { over: refused('The user goes on by themself. Stop here, in a few words.') }
            report.push(
              `${n + 1}. not done: the user did something on the ${thing} themself and now says: ${go}`
            )
            trouble = true
            break
          }
          outcome = {
            said:
              error.message === 'covered'
                ? 'Something lies over it: ' + JSON.stringify(error.detail ?? '')
                : (reasons[error.message] ?? 'This did not work (' + error.message + ').'),
            stop: true
          }
        }
        report.push(`${n + 1}. ${outcome.said}`)
        if (outcome.stop && !(outcome.asks && steps[n + 1]?.do === 'answer')) {
          trouble = !outcome.asks && !outcome.fine
          const left = steps.length - n - 1
          if (left) report.push(`The other ${left} steps were not done.`)
          break
        }
      }
      return { report, trouble }
    }
  }
}
export type Basis = ReturnType<typeof basis>
