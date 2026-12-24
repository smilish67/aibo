import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { scrub } from '../secrets.ts'
import type { ReadSession } from './read-access.ts'
import { closedFile } from './reading.ts'
import { called } from './tools/things.ts'
import { refused, type Tool } from './tools/tool.ts'
import type { Entry, Observation, Running } from './turn.ts'

// What the person let Aibo read although others cannot see it. The agent has it in mind for the rest
// of the conversation, so the app keeps in mind where it came from. Before others get to see
// something Aibo writes, the person says yes once more.

export type Confided = {
  name: string
  /** The room it was said in. Whoever is in there knows it already. */
  room?: string
  /** The request in which it was read. */
  request: string
  /** Who may know it by the person's word: for good, or while one request lasts. */
  told: Map<string, true | string>
  /** Who should not. A later yes may be about something else, so it holds for its request only. */
  kept: Set<string>
}
export type Source = Confided & { id: string }
/** Everybody in the workspace, where a room could stand as well. */
export const everybody = 'everybody'

/** The same, and what was opened is noted at the conversation. */
export const noting = (entry: Entry, request: string, reading: ReadSession): ReadSession => ({
  ...reading,
  async permit(kind, things) {
    const yes = await entry.session.during(reading.permit(kind, things))
    if (yes)
      for (const { id, name, room, shared } of things) {
        const before = entry.confided.get(id)
        // Reading on in the same request changes nothing, until the person let others see what was
        // read up to then.
        if (shared || (before?.request === request && !before.told.size)) continue
        const kept = before?.kept ?? new Set<string>()
        entry.confided.set(id, { name, room, request, told: new Map(), kept })
      }
    return yes
  },
  until: (signal) => noting(entry, request, reading.until(signal))
})

/** The one who talks and those who make something tell each other what they know, and where it is from
 * goes along. What was read since the last yes counts before the yes. */
export function confide(from: Entry | undefined, to: Entry | undefined) {
  for (const [id, thing] of from?.confided ?? [])
    if (!thing.told.size || !to?.confided.has(id)) to?.confided.set(id, thing)
}
/** Whether somebody else would get to see it. From a room, somebody who is not in there. */
export async function reaches({ db }: Context, a: Actor, whom: string, from?: string) {
  const inside = (room: string) =>
    sql`EXISTS(SELECT 1 FROM channel_members c WHERE c.channel_id=${room} AND c.user_id=m.user_id)`
  return !!(await db.one(sql`SELECT 1 FROM workspace_members m
    WHERE m.workspace_id=${a.workspaceId} AND m.user_id<>${a.user.id}
      ${whom === everybody ? sql.empty() : sql`AND ${inside(whom)}`}
      ${from ? sql`AND NOT ${inside(from)}` : sql.empty()} LIMIT 1`))
}
async function kept<T extends { room?: string }>(ctx: Context, a: Actor, whom: string, things: T[]) {
  const news: T[] = []
  for (const thing of things) if (await reaches(ctx, a, whom, thing.room)) news.push(thing)
  return news
}

/** What the conversation holds that is not for everybody in the project, and nobody said that it may be. */
export const holdsBack = (ctx: Context, { a, entry }: Running): Promise<Source[]> =>
  kept(
    ctx,
    a,
    everybody,
    [...entry.confided].flatMap(([id, thing]) =>
      thing.told.get(everybody) === true ? [] : [{ id, ...thing }]
    )
  )

const short = (text: string, most: number) => (text.length > most ? text.slice(0, most) + '…' : text)
const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
function list(things: { name: string }[]) {
  const names = [...new Set(things.map(({ name }) => short(scrub(name), 60)))]
  return names.slice(0, 3).join(', ') + (names.length > 3 ? ' …' : '')
}

/** Asks before others get to see what may hold something only the person could see. An answer means
 * that it must not be done. */
export async function keptBack(
  ctx: Context,
  run: Running,
  { shows }: Tool,
  args: unknown
): Promise<Observation | undefined> {
  if (!shows) return
  const { a, entry, input, withheld } = run
  const room = await shows.room?.(run, args)
  // Without a room there is nobody it could reach. The tool says so itself.
  if (shows.room && !room) return
  const whom = room && room.kind !== 'public' ? room.id : everybody

  const words = (await shows.words(args, run)).flatMap((text) => (text ? [scrub(text)] : []))
  // What the person says themself is theirs to tell.
  const said = input.news ? '' : flat(scrub(input.text))
  const own = words.every((text) => said.includes(flat(text)))
  const open = ({ told }: Confided) =>
    [whom, everybody].some((one) => told.get(one) === true || told.get(one) === input.id)
  const sources = own
    ? []
    : await kept(
        ctx,
        a,
        whom,
        [...entry.confided.values()].filter((thing) => !open(thing))
      )
  const sent = ((await shows.files?.(run, args)) ?? []).flatMap((file) =>
    file && !file.locked ? [closedFile(file)] : []
  )
  const files = await kept(
    ctx,
    a,
    whom,
    sent.filter((file) => !file.shared)
  )
  if (!sources.length && !files.length) return

  if (!withheld.has(whom)) {
    const source = list([...sources, ...files])
    const answer = await input.ask(
      a,
      {
        kind: 'permission',
        title: !sources.length
          ? files.some((file) => file.room)
            ? tr('{source} is from a private conversation. Let others see it too?', { source })
            : tr('Only you can see {source} so far. Let others see it too?', { source })
          : room
            ? tr('This may hold what I read in {source}. Send it to {room}?', {
                source,
                room: called(room)
              })
            : tr('This may hold what I read in {source}. Put it where others can see it?', { source }),
        ...(words.length ? { detail: short(words.join('\n'), 1200), quote: true as const } : {}),
        options: [
          { id: 'yes', label: tr('Go ahead') },
          { id: 'no', label: tr("Don't") }
        ]
      },
      input.emit,
      input.signal
    )
    if (answer === 'yes') {
      for (const { told, kept } of sources) told.set(whom, kept.has(whom) ? input.id : true)
      return
    }
    withheld.add(whom)
    for (const thing of sources) thing.kept.add(whom)
  }
  return refused(
    'Nothing was written. It may hold what only the user could see, and they did not agree that others see it. Tell them here instead, and do not try another way.'
  )
}
