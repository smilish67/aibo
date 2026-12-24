import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { sql } from '../../../db/connect.ts'
import { localDay, localTime, timeZone } from '../../apps/clock.ts'
import {
  isOver,
  most,
  nextTurn,
  putBack,
  reschedule,
  schedule,
  scheduledBy,
  timesADay,
  timesOf,
  unschedule,
  type Scheduled
} from '../../apps/scheduled.ts'
import { embedded } from '../../desktop/host.ts'
import { scrub } from '../../secrets.ts'
import type { Observation, Running } from '../turn.ts'
import { refused, tool, type Shared } from './tool.ts'

const moment = (at: Date) =>
  [
    at.toLocaleDateString('en', { weekday: 'long', timeZone: timeZone() }),
    localDay(at),
    localTime(at)
  ].join(' ')
/** One of them as Aibo reads it. */
const page = (one: Scheduled, project?: string) => {
  const next = nextTurn(one)
  return {
    id: one.id,
    name: one.name,
    [one.remind ? 'reminder' : 'task']: one.task,
    cron: one.cron,
    once: one.once || undefined,
    state: isOver(one) ? 'over' : one.on ? 'on' : 'off',
    next: next && moment(next),
    project,
    last: one.last && {
      at: moment(new Date(one.last.at)),
      ...(one.last.quiet
        ? { nothing_to_tell: true }
        : { [one.last.failed ? 'did_not_work' : 'told']: one.last.text })
    }
  }
}
/** More than this on one day is worth a word about what it costs. */
const often = 4
/** Longer ahead than anybody means who says a day of the year. */
const nearlyAYear = 330 * 864e5

export const scheduledTools = ({ ctx }: Shared) => {
  async function listed(run: Running, own: Scheduled[]) {
    const projects = await ctx.db.rows<{ id: string; name: string }>(
      sql`SELECT id,name FROM projects WHERE workspace_id=${run.a.workspaceId}`
    )
    return own.map((one) =>
      page(one, one.projectId === run.p ? undefined : projects.find((x) => x.id === one.projectId)?.name)
    )
  }
  function done(run: Running, verb: string, id: string, back: () => Promise<unknown>) {
    run.touched.push({ kind: 'section', section: 'apps', label: tr('Scheduled tasks') })
    run.undoable({ what: tr('Scheduled task'), ids: [id], verb, back })
  }
  const set = (one: Scheduled): Observation => ({
    status: 'result',
    message: [
      'It is set.',
      embedded() &&
        'It happens while this app is open. What it misses it does once, as soon as the app opens again. Say so only when that matters for this.',
      !one.remind &&
        timesADay(one) > often &&
        `It comes round ${timesADay(one)} times a day, and each time uses up some of the allowance the user has for their model. Tell them so in a few words.`
    ]
      .filter(Boolean)
      .join(' '),
    data: page(one)
  })

  return {
    schedule_task: tool({
      own: true,
      doing: word('Setting a time'),
      about: ({ name }) => name,
      description:
        'Do something for the user by yourself at a set time, once or again and again, or remind them of something. Only when they ask for that. At that time you work without them and without this conversation: you look, write and prepare, but nothing that needs a yes, and tell them only if there is something to tell. With an id it changes, stops or removes what is set. Without anything it lists what is set.',
      args: z.strictObject({
        id: Id.optional().describe('Only for one that is there'),
        name: z.string().trim().min(1).max(60).optional().describe('What it is, in a few words'),
        task: z
          .string()
          .trim()
          .min(1)
          .max(4000)
          .optional()
          .describe(
            'Written to yourself, so that it stands on its own: what to look at, what counts as worth telling, where the result goes. For a reminder just the words they are to hear'
          ),
        cron: z
          .string()
          .max(120)
          .optional()
          .describe(
            'Five cron fields by the clock of the user, digits only. The first is one number, so it comes round once an hour at most. 0 9 * * 1-5 is every weekday at nine'
          ),
        once: z
          .boolean()
          .optional()
          .describe('Only the next time the fields fit. For one day give its day and month as well'),
        remind: z.boolean().optional().describe('There is nothing to do then, only to say'),
        state: z.enum(['on', 'off', 'removed']).optional()
      }),
      async run(run, { id, state, ...wish }) {
        const { a, p, input } = run
        const own = await scheduledBy(ctx, a)
        const before = own.find((one) => one.id === id)
        if (id && !before)
          return refused('Nothing with that id is set. This is:', await listed(run, own))
        const asked = Object.values({ ...wish, state }).some((value) => value !== undefined)
        if (!asked)
          return own.length
            ? { status: 'result', data: await listed(run, before ? [before] : own) }
            : { status: 'result', message: 'Nothing is set for a time.' }
        // What sets itself again would never end.
        if (input.news) return refused('Only the user sets a time. Suggest it to them if it would help.')

        if (before && state === 'removed') {
          await unschedule(ctx, a, before.id)
          done(run, tr('removed§task'), before.id, () => putBack(ctx, a, { before }))
          return { status: 'result', message: `“${before.name}” is no longer set.` }
        }
        if ([wish.name, wish.task].some((text) => text && scrub(text) !== text))
          return refused('Nothing was set. This looks like it holds a secret.')
        const cron = wish.cron === undefined ? before?.cron : timesOf(wish.cron)
        if (wish.cron !== undefined && !cron)
          return refused(
            'That is no time that can be set. It takes five cron fields in digits, the first of them one number: once an hour is the most often it can be.'
          )
        const { name = before?.name, task = before?.task } = wish
        if (!name || !task || !cron) return refused('A new one needs a name, a task and cron.')
        const { once = !!before?.once, remind = !!before?.remind } = wish
        const next = nextTurn({
          ...(before ?? ({} as Scheduled)),
          cron,
          once,
          on: true,
          ranAt: null,
          since: new Date().toISOString()
        })!
        if (once && +next - Date.now() > nearlyAYear)
          return refused(`That moment is over. It would come round again only on ${moment(next)}.`)

        if (before) {
          const change = await reschedule(ctx, a, before.id, {
            name,
            task,
            cron,
            once,
            remind,
            // Whoever gives it a new time wants it to happen.
            on: state ? state === 'on' : before.on || wish.cron !== undefined
          })
          done(run, tr('changed§task'), before.id, () => putBack(ctx, a, change))
          return change.after.on
            ? set(change.after)
            : { status: 'result', message: 'It is off.', data: page(change.after) }
        }
        const same = own.find((one) => one.name.toLowerCase() === name.toLowerCase() && !isOver(one))
        if (same)
          return refused(
            `“${same.name}” is set already. Change that one by its id, or give this one another name.`,
            page(same)
          )
        if (own.filter(({ on }) => on).length >= most)
          return refused(
            `${most} are set, and more are not possible. The user decides which one stops.`,
            await listed(run, own)
          )
        const after = await schedule(ctx, a, p, { name, task, cron, once, remind })
        done(run, tr('set§task'), after.id, () => putBack(ctx, a, { after }))
        return set(after)
      }
    })
  }
}
