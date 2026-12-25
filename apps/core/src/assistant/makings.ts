import type { AssistantLink } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { audience } from '../desk/access.ts'
import { givePlace, keepPlace, type Region } from '../desk/board.ts'
import { viewSize, viewsOf } from '../desk/views.ts'
import { scrub } from '../secrets.ts'
import type { InFront } from '../work/common.ts'
import type { Answer } from './answer.ts'
import type { Ask, Said } from './asks.ts'
import type { Live } from './live.ts'
import type { onlookers } from './onlookers.ts'
import { conversationKey, type Emit, type Feedback, type Progress } from './progress.ts'
import type { ReadSession } from './read-access.ts'
import { calledOff } from './stop.ts'
import { openDocuments } from './tools/documents.ts'
import { plain } from './tools/things.ts'
import type { LiveInput, LiveOutcome, News, Observation, Running, ToTell } from './turn.ts'
import { noModel, whyNot } from './why.ts'
import type { Paper } from './written.ts'

// What takes longer than a moment is made beside the talk, by the same Aibo in a conversation of its
// own that splits off from it. To the person there is one Aibo: they see what is being made where it
// will lie, go on talking, and what they say about it reaches whoever makes it. docs/agentic-space.md
// says why.

export const kinds = ['document', 'view', 'issues', 'research', 'code', 'other'] as const
export type Kind = (typeof kinds)[number]

/** What everybody sees of it who has the project open. */
export type Making = {
  id: string
  title: string
  kind: Kind
  /** `waiting`: enough is being made already, and it comes next. */
  state: 'waiting' | 'working' | 'done' | 'failed' | 'stopped'
  since: string
  /** The request that had the last word on it. */
  turn: string
  /** That request came from the device that hears this. */
  mine: boolean
  /** Where it will lie on the canvas, if it has a place there. */
  place?: Region
  /** The card that is there: what was made, or what is being changed. */
  card?: string
  doing?: string
  links?: AssistantLink[]
  /** It has something to say that the person has not heard yet. */
  news?: true
}
export type MakingFrame =
  | { type: 'making'; making: Making }
  /** What is written of it so far, or of the sketch of what it is going to be. From 0 on it begins
   * anew. */
  | { type: 'laid'; id: string; from: number; text: string; sketch?: true }

/** What one request of the person can do with all this. */
export type Makings = {
  begin: (run: Running, wanted: { title: string; kind: Kind }, id: string) => Promise<Observation>
  tell: (run: Running, title: string, id: string) => Promise<Observation>
  stop: (title?: string) => Observation
  /** Draws what it is going to be, for the person to look at until the real one is there. */
  sketch: (title: string) => { more: (text: string) => void; end: () => void } | undefined
  /** What Aibo knows of it while it talks. */
  now: () => object[] | undefined
}
/** What whoever makes something is given along. */
export type Desk = {
  title: string
  kind: Kind
  /** What the person said that wanted it. */
  words: string
  /** The id for the first thing that is laid down, as long as nothing lies there. */
  vacant: () => string | undefined
  /** That thing by its name, before it is there. */
  itself: (name: string) => AssistantLink | undefined
  /** Everything that is done for one request is taken back together. */
  undoable: Running['undoable']
  /** The person watches it being written. */
  write: { begin: (paper: Paper) => void; more: (text: string) => void }
  /** What the person sees of it already, if that is still news here. */
  sketched: () => string | undefined
}

type Job = Omit<Making, 'mine' | 'news' | 'since'> & {
  /** What it was called when it was begun. */
  wanted: string
  conversation: string
  /** The conversation it is made in. */
  scope: string
  a: InFront
  p: string
  since: number
  /** The request that had the last word on it. */
  input: LiveInput
  undoable: Running['undoable']
  /** What it is going to be, as far as somebody has drawn it, and what is written of the real one. */
  sketch?: string
  text: string
  /** The real one has begun. */
  begun?: true
  /** Whoever makes it has not heard of the sketch yet. */
  untold?: true
  /** Questions to the person that wait, and what it has in hand. */
  open: Map<string, Progress>
  /** What they had asked to see as soon as it is there. */
  awaited?: Progress
  /** How much of the talk it has heard. */
  heard: number
  /** Only what the latest turn says counts. */
  turns: number
  halt?: AbortController
  stopped?: true
  over?: number
  news?: News
  telling?: true
}
type Parts = {
  companion: Live
  readSession: (a: Actor, signal: AbortSignal, emit?: Emit) => ReadSession
  ask: Ask
  said: Said
  looking: ReturnType<typeof onlookers>
  playback: Feedback
  /** Reaches somebody who is not at the PC with a question that waits. */
  carry: (a: Actor, to: string, emit: Emit) => Emit
  letter: (a: Actor, to: string, tag: string, body: string) => Promise<void>
  /** What came of it, for “open that”. */
  latest: (conversation: string, link: AssistantLink) => void
}

/** So many at a time. More would get in each other's way, and all of them cost the person's allowance. */
const atOnce = 4
/** So long something that is finished can still be talked about, in milliseconds, and so many of them. */
const rests = 30 * 60_000
const resting = 3
/** The room something takes. What has none here is seen beside Aibo only. */
const room: Partial<Record<Kind, { width: number; height: number }>> = {
  document: { width: 400, height: 560 },
  view: viewSize,
  research: { width: 760, height: 450 }
}
const called: Partial<Record<Kind, string>> = {
  document: 'a document',
  view: 'a view',
  issues: 'issues',
  research: 'research',
  code: 'a change to code'
}
const quiet = ' Unless they asked for something else as well, end with “…” alone.'
const begun: Observation = { status: 'result', message: 'Begun, and the user sees it.' + quiet }
/** What a sketch says. The parts of a view lie beside each other, those of anything else below. */
const parts = (kind: Kind) =>
  kind === 'view'
    ? 'one line for each part, with its name, a colon, and what you know of it already in a few words'
    : 'its headings, each with what you know of it already in a few words'
const empty = (title: string, kind: Kind): Observation => ({
  status: 'result',
  message: `Begun. The user sees an empty sheet where it will lie. Fill it for now, right away and without thinking it over, with what it is going to be: <sketch title="${title}">, ${parts(kind)}, </sketch>. Nobody hears that. Then you are through, unless they asked for something else as well.`
})
const refused = (message: string): Observation => ({ status: 'refused', message })
const worded = (text: string) => /[\p{L}\p{N}]/u.test(text)
const listed = (jobs: Job[]) => jobs.map(({ title }) => `“${title}”`).join(', ')

export function installMakings(ctx: Context, parts: Parts) {
  const { companion, readSession, ask, said, looking, playback, carry, letter, latest } = parts
  const jobs = new Map<string, Job>()
  /** What was said since something is being made, so that whoever hears of it later hears all of it. */
  const talk = new Map<string, { n: number; lines: { n: number; text: string }[] }>()
  // What is broken off because the app goes has nothing more to say.
  ctx.app.addHook('preClose', async () => jobs.clear())

  const going = ({ state }: Job) => state === 'working' || state === 'waiting'
  const working = ({ state }: Job) => state === 'working'
  const of = (conversation: string) =>
    [...jobs.values()].filter((job) => job.conversation === conversation)
  const titled = (conversation: string, title: string) =>
    of(conversation).findLast((job) => [job.title, job.wanted].some((t) => plain(t) === plain(title)))

  function seen(job: Job, device: string): Making {
    const { id, title, kind, state, turn, place, card, doing, links } = job
    return {
      id,
      title,
      kind,
      state,
      turn,
      mine: job.a.deviceId === device,
      since: new Date(job.since).toISOString(),
      ...(place && !card && { place }),
      ...(card && { card }),
      ...(doing && { doing }),
      ...(links?.length && { links }),
      ...(job.news && { news: true as const })
    }
  }
  const show = (job: Job) =>
    looking.tell(job.conversation, (device) => ({ type: 'making', making: seen(job, device) }))
  /** There is something to tell of it, or no longer. Reaches the person also while another
   * conversation is in front of them. */
  const spread = ({ a, id }: Job) =>
    void ctx.security.publish(audience(a), { type: 'app:changed', appId: id }).catch(() => {})
  function told(job: Job) {
    if (!job.news) return
    delete job.news
    spread(job)
  }
  const laid = ({ id }: Job, from: number, text: string, sketch?: true) => ({
    ...{ type: 'laid' as const, id, from, text },
    ...(sketch && { sketch })
  })
  /** `anew`: what was there before counts no more. */
  function write(job: Job, text: string, anew?: true) {
    const before = anew ? '' : job.text
    job.text = before + text
    looking.tell(job.conversation, laid(job, before.length, text))
  }
  function draw(job: Job, text: string) {
    const before = job.sketch ?? ''
    job.sketch = before + text
    looking.tell(job.conversation, laid(job, before.length, text, true))
  }

  /** What was said that it has not heard, and what is said now. */
  function sinceThen(job: Job) {
    const { n = 0, lines = [] } = talk.get(job.conversation) ?? {}
    const missed = lines.filter((line) => line.n > job.heard).map(({ text }) => text)
    job.heard = n
    return [...missed, 'User: ' + scrub(job.input.text)].join('\n')
  }
  /** So that it becomes what the person was shown. Told once. */
  function sketched(job: Job) {
    const { sketch, untold } = job
    delete job.untold
    if (untold && sketch)
      return `Until the real one is there, the user sees this sketch of it:\n${scrub(sketch.trim())}`
  }
  function task(job: Job) {
    const others = of(job.conversation).filter((one) => one !== job && going(one))
    const what = called[job.kind] ? `, most likely ${called[job.kind]}` : ''
    return [
      `App notice: you are the one at the desk now. Make “${job.title}”${what}.`,
      job.card && 'There is something of this name already. Change it, do not make a second one.',
      sketched(job),
      others.length > 0 &&
        `You are making this at the same time, so leave it alone here: ${listed(others)}.`,
      'The user wants it with these words:',
      sinceThen(job)
    ]
      .filter(Boolean)
      .join('\n')
  }

  function start(job: Job, words = task(job)) {
    const { a, p, conversation, scope, input } = job
    // What it had asked, or had in hand, ends with the turn before.
    for (const [asked, { type }] of job.open) {
      const over: Progress = type === 'hand' ? { type, on: false } : { type: 'answered', id: asked }
      looking.tell(conversation, { ...over, making: job.id })
    }
    job.open.clear()
    const id = job.id + '/' + ++job.turns
    const turn = job.turns
    const halt = (job.halt = new AbortController())
    const { signal } = halt
    const current = () => jobs.get(job.id) === job && job.turns === turn
    told(job)
    Object.assign(job, { state: 'working', doing: undefined, over: undefined })
    delete job.stopped
    show(job)
    const watched = looking.begin(
      scope,
      {
        id,
        prompt: job.title,
        by: a.deviceId,
        workspaceId: a.workspaceId,
        userId: a.user.id,
        projectId: p,
        areaId: a.areaId
      },
      (frame) => current() && passOn(job, frame)
    )
    const emit = carry(a, 'aibo/' + p, watched.emit)
    const reading = readSession(a, signal, emit)
    const { subject, blockIds, last, terminal, history, recall, asked, handed } = input
    let drawn = false
    const making: Desk = {
      title: job.title,
      kind: job.kind,
      words: input.text,
      vacant: () => (job.card ? undefined : job.id),
      itself: (name) =>
        job.place && !job.card && plain(name) === plain(job.title)
          ? { kind: 'board', projectId: p, id: job.id, label: job.title }
          : undefined,
      undoable: job.undoable,
      write: {
        begin({ kind, title }) {
          if (!current()) return
          delete job.doing
          if (title && !job.card) job.title = title
          drawn = kind === 'sketch'
          if (drawn) job.sketch = ''
          else {
            job.begun = true
            write(job, '', true)
          }
          show(job)
        },
        more(text) {
          if (current()) (drawn ? draw : write)(job, text)
        }
      },
      sketched: () => sketched(job)
    }
    companion
      .run(a, p, {
        id,
        scope,
        text: words,
        ...{ subject, blockIds, last, terminal, history, recall, asked, handed },
        ...{ signal, emit, reading, ask, feedback: playback },
        stopped: () => !!job.stopped,
        apart: { conversation, held: [], making }
      })
      .then(async (outcome) => {
        const allowed = await reading.valid()
        if (!current()) return
        if (outcome && allowed) return end(job, outcome)
        companion.clear(scope)
        end(job, {
          answer: outcome
            ? { text: tr('What I may read was changed while I was at work, so I left the answer out.') }
            : noModel(),
          failed: true
        })
      })
      .catch((error) => {
        if (!current()) return
        if (!job.stopped) ctx.app.log.warn({ code: error?.code }, 'What was being made broke off')
        end(job, { answer: whyNot(error), failed: error })
      })
      .finally(() => watched.end({ text: '' }))
  }

  /** What it does is seen beside the talk. The screen stays where it is, whatever it does. */
  function passOn(job: Job, frame: Progress) {
    if (frame.type === 'work') {
      // A step is over in a moment, and then the model thinks. Until the next one it says what was
      // done last. Its name is in the line above already.
      const label = frame.step.label.replace(' · ' + job.title, '')
      if (job.doing === label) return
      job.doing = label
      return show(job)
    }
    if ((frame.type === 'show' || (frame.type === 'tab' && !('quiet' in frame))) && !frame.made) {
      job.awaited = { ...frame, awaited: true }
      return
    }
    if (frame.type === 'show') {
      const { link } = frame
      if (job.card || (link.kind !== 'board' && link.kind !== 'document')) return
      // It is there now, in the place that was kept for it or in one of its own.
      Object.assign(job, { card: link.id, text: '', sketch: undefined })
      givePlace(job.id)
      return show(job)
    }
    if (frame.type === 'ask' || frame.type === 'read-access') job.open.set(frame.id, frame)
    else if (frame.type === 'answered') job.open.delete(frame.id)
    else if (frame.type === 'hand')
      if (frame.on) job.open.set('hand', frame)
      else job.open.delete('hand')
    else if (frame.type !== 'tab' || !('quiet' in frame)) return
    looking.tell(job.conversation, { ...frame, making: job.id })
  }

  function end(job: Job, outcome: LiveOutcome) {
    const { a, p, conversation, stopped } = job
    const { answer, aloud, trail, secret, failed, link } = outcome
    givePlace(job.id)
    job.open.clear()
    Object.assign(job, { doing: undefined, text: '', sketch: undefined, over: Date.now() })
    delete job.halt
    job.state = stopped ? 'stopped' : failed ? 'failed' : 'done'
    if (link) latest(conversation, link)
    if (!stopped) {
      const idOf = (link: AssistantLink) => ('id' in link && link.id) || link.label
      const target = job.awaited?.type === 'show' ? job.awaited.link : undefined
      // What it wanted to make under this name may not have come about.
      const gone = target && idOf(target) === job.id && !job.card
      const awaited = failed || gone ? undefined : job.awaited
      const links = [...(answer.links ?? [])]
      // If they are at something by then, a button leads there.
      if (awaited && target && !links.some((one) => idOf(one) === idOf(target))) links.unshift(target)
      job.links = links
      const words = worded(answer.text)
      if (words || awaited) {
        job.news = { plain: { ...answer, links }, links, aloud, trail, secret, awaited }
        spread(job)
        if (words && !secret) void letter(a, 'aibo/' + p, 'making-' + job.id, answer.text)
      } else companion.note(conversation, `You finished “${job.title}”.`)
    }
    show(job)
    proceed()
  }
  /** Something is over. What waits comes next, and what has rested for long is put away. */
  function proceed() {
    for (const job of jobs.values())
      if (job.state === 'waiting' && of(job.conversation).filter(working).length < atOnce) start(job)
    for (const conversation of new Set([...jobs.values()].map((job) => job.conversation))) {
      const over = of(conversation)
        .filter((job) => job.over && !job.news)
        .sort((x, y) => y.over! - x.over!)
      for (const [i, job] of over.entries())
        if (i >= resting || Date.now() - job.over! > rests) forget(job)
      if (!of(conversation).length) talk.delete(conversation)
    }
  }
  function forget(job: Job) {
    jobs.delete(job.id)
    givePlace(job.id)
    companion.clear(job.scope)
  }

  /** Somebody who presses stop, or clears the talk, no longer wants what is just being begun. Who only
   * goes on talking still does. */
  const calledBack = ({ input: { signal } }: Running) =>
    signal.aborted && (signal.reason as Error | undefined)?.message !== 'next'
  /** An undo, or the person, may have taken it off the canvas since. */
  const lies = (p: string, card: string) =>
    ctx.db.one(sql`SELECT b.id FROM board_cards b LEFT JOIN project_documents d ON d.card_id=b.id
      WHERE b.id=${card} AND b.project_id=${p} AND b.removed_at IS NULL AND d.archived_at IS NULL`)

  /** The person said something about it. `id` and `kind` are for the case that there is nothing of it any more. */
  async function hear(
    job: Job,
    run: Running,
    { turn, id, inView, kind = job.kind }: { turn: string; id: string; inView?: Region; kind?: Kind }
  ): Promise<Observation> {
    const { input, undoable, a, p } = run
    // Words about something that waits for an answer are the answer, and it goes on from there.
    const asked = [...job.open.values()].find((frame) => frame.type === 'ask')
    if (asked && said(a, asked.id, input.text)) return begun
    const { news, awaited } = job
    const size = going(job) || (job.card && (await lies(p, job.card))) ? undefined : room[kind]
    // Stopped before it was there, or taken back. Its place may be somebody else's by now.
    const place = size && (await keepPlace(ctx, a, p, id, size, inView))
    if (calledBack(run)) {
      givePlace(id)
      return refused('Stopped.')
    }
    if (place) {
      // Whoever still shows the one before puts it away.
      told(job)
      show(job)
      jobs.delete(job.id)
      for (const old of ['card', 'sketch', 'begun', 'untold'] as const) delete job[old]
      // They still want to see it once it is there.
      if (awaited?.type === 'show' && 'id' in awaited.link && awaited.link.id === job.id)
        job.awaited = { ...awaited, link: { ...awaited.link, id } }
      Object.assign(job, { id, kind, place, since: Date.now() })
    }
    jobs.set(job.id, job)
    const { state: was, input: before } = job
    Object.assign(job, { input, undoable, a, turn })
    if (was === 'waiting') {
      job.input = { ...input, text: before.text + '\nUser: ' + input.text }
      return begun
    }
    const how = place
      ? 'since you were at it. Nothing of it lies there now, so make all of it.'
      : was === 'working'
        ? 'while you were at it. Take it in and go on. What you had not finished writing is gone, so write that anew from the top.'
        : was === 'done'
          ? 'since you were at it. Change it, and leave the rest of it as it is.'
          : 'since you broke off. Go on from there.'
    const missed = news && scrub((news.plain as Answer).text)
    start(
      job,
      [
        `App notice: the user has said something about “${job.title}” ${how}`,
        missed &&
          worded(missed) &&
          `They may not have heard what you said at the end: “${missed}” Say again what of it still counts.`,
        sinceThen(job)
      ]
        .filter(Boolean)
        .join('\n')
    )
    return place ? empty(job.title, job.kind) : begun
  }
  function halt(job: Job) {
    delete job.awaited
    if (job.state === 'waiting') {
      Object.assign(job, { state: 'stopped', over: Date.now() })
      givePlace(job.id)
      return show(job)
    }
    job.stopped = true
    // It may be about to begin.
    if (!companion.interrupt(job.scope)) job.halt?.abort(calledOff('stop'))
  }
  /** What is there of this name already, when it is one of a kind that has names. */
  async function already(run: Running, { title, kind }: { title: string; kind: Kind }) {
    const same = (one: { title: string }) => plain(one.title) === plain(title)
    if (kind === 'view') return (await viewsOf(ctx, run.a, run.p)).find(same)?.id
    if (kind === 'document') return (await openDocuments(ctx, run)).find(same)?.id
  }

  return {
    /** For one request of the person. `inView`: the part of the canvas they have in front of them. */
    in: (conversation: string, turn: string, inView?: Region): Makings => ({
      async begin(run, wanted, id) {
        const known = titled(conversation, wanted.title)
        if (known) return hear(known, run, { turn, id, inView, kind: wanted.kind })
        const { a, p, input, undoable } = run
        const card = await already(run, wanted)
        const size = card ? undefined : room[wanted.kind]
        const place = size && (await keepPlace(ctx, a, p, id, size, inView))
        if (calledBack(run)) {
          givePlace(id)
          return refused('Stopped.')
        }
        const job: Job = {
          ...wanted,
          ...{ id, wanted: wanted.title, turn, card, place, a, p, input, undoable, conversation },
          scope: conversation + '/' + id,
          state: 'waiting',
          since: Date.now(),
          text: '',
          open: new Map(),
          heard: talk.get(conversation)?.n ?? 0,
          turns: 0
        }
        jobs.set(id, job)
        if (of(conversation).filter(working).length < atOnce) start(job)
        else show(job)
        return place ? empty(wanted.title, wanted.kind) : begun
      },
      async tell(run, title, id) {
        const all = of(conversation)
        const job = titled(conversation, title) ?? (all.length === 1 ? all[0] : undefined)
        if (job) return hear(job, run, { turn, id, inView })
        return refused(
          all.length
            ? `Nothing of this name is being made. There is ${listed(all)}.`
            : 'Nothing is being made. What is there already is changed with make, under its own name.'
        )
      },
      stop(title) {
        const wanted = of(conversation).filter(
          (job) => going(job) && (!title || job === titled(conversation, title))
        )
        if (!wanted.length) return refused('Nothing like that is being made any more.')
        wanted.forEach(halt)
        return { status: 'result', message: 'Stopped, and the user sees it.' + quiet }
      },
      sketch(title) {
        const job = titled(conversation, title) ?? of(conversation).findLast((one) => one.turn === turn)
        if (!job?.place || job.card || job.sketch !== undefined || job.begun) return
        return {
          more: (text) => draw(job, text),
          end() {
            // Whoever has begun already goes by its own.
            if (!job.begun) job.untold = true
          }
        }
      },
      now() {
        const all = of(conversation).filter((job) => going(job) || job.news)
        if (!all.length) return
        return all.map(({ title, kind, state, doing, text, open }) => ({
          title,
          kind,
          state,
          doing,
          waits_for_an_answer_to: [...open.values()].find((frame) => frame.type === 'ask')?.title,
          // How far the writing is, by its last heading.
          written_up_to: [...text.matchAll(/^#{1,4} (.+)$/gm)].at(-1)?.[1]
        }))
      }
    }),
    /** A turn of the talk is over. */
    said(conversation: string, ...texts: string[]) {
      if (!of(conversation).length) return
      const { n, lines } = talk.get(conversation) ?? { n: 0, lines: [] }
      const more = texts.map((text, i) => ({ n: n + 1 + i, text: scrub(text).slice(0, 1200) }))
      talk.set(conversation, { n: n + texts.length, lines: [...lines, ...more].slice(-40) })
    },
    /** The person pressed stop. Where that is not for a single one, it means everything. */
    stop(conversation: string, id?: string) {
      const all = of(conversation).filter((job) => going(job) && (!id || job.id === id))
      if (all.length) companion.note(conversation, `The user stopped ${listed(all)}.`)
      all.forEach(halt)
    },
    clear(conversation: string) {
      for (const job of of(conversation)) {
        told(job)
        forget(job)
        job.halt?.abort()
        if (going(job)) show(Object.assign(job, { state: 'stopped', doing: undefined }))
      }
      talk.delete(conversation)
    },
    /** For somebody who comes to watch: what is being made, as far as it is. */
    frames: (conversation: string, device: string): (MakingFrame | (Progress & { making: string }))[] =>
      of(conversation)
        .filter((job) => going(job) || job.news)
        .flatMap((job) => [
          { type: 'making' as const, making: seen(job, device) },
          ...(job.sketch ? [laid(job, 0, job.sketch, true)] : []),
          ...(job.text ? [laid(job, 0, job.text)] : []),
          ...[...job.open.values()].map((frame) => ({ ...frame, making: job.id }))
        ]),
    /** Everything that this person has not heard of, in whichever conversation it was made. */
    untold: (a: Actor) =>
      [...jobs.values()]
        .filter(
          ({ news, conversation, p, a: { areaId } }) =>
            news && conversation === conversationKey({ ...a, areaId }, p)
        )
        .map(({ id, turn, p, a: { areaId = 'main' } }) => ({ id, turn, projectId: p, areaId })),
    /** One of them is finished, and the person has not heard of it. */
    news(conversation: string): ToTell | undefined {
      const job = of(conversation).find((one) => one.news && !one.telling)
      const news = job?.news
      if (!job || !news) return
      job.telling = true
      return {
        ...news,
        text: '',
        async over(heard) {
          delete job.telling
          if (!heard || job.news !== news) return
          told(job)
          delete job.awaited
          const { text } = news.plain as Answer
          const what = job.state === 'failed' ? 'You could not finish' : 'You finished'
          companion.note(
            conversation,
            `${what} “${job.title}” and told the user: ${text.replace(/\s+/g, ' ')}`
          )
          show(job)
        }
      }
    }
  }
}
