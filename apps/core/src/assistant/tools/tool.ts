import type { z } from 'zod'
import type { AssistantLink } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../../db/connect.ts'
import { deeds } from '../../arcadia/deeds.ts'
import { fail, type Context } from '../../contract.ts'
import { moveCards } from '../../desk/trash.ts'
import type { AgentStep } from '../../agents/session.ts'
import type { Found } from '../app-files.ts'
import type { Research, Researchers } from '../research.ts'
import type { Observation, Role, Running } from '../turn.ts'
import type { Undo } from '../undo.ts'
import type { StepKind } from '../works.ts'
import type { Room } from './things.ts'

/** What outlives a request and belongs to every conversation of this app. */
export type Shared = {
  ctx: Context
  /** The latest research of each conversation. It outlives the request that began it. */
  looking: Map<string, Research>
  researches: Researchers
  undo: Undo
  /** Names a step of the agent for whoever watches. */
  describe: (step: AgentStep, folder: string) => { kind: StepKind; label: string } | undefined
}

/** What there is where Aibo works. */
export type Place = {
  /** The PC app, with its folders and sessions. */
  pc: boolean
  /** The agent has a web and a folder of its own. */
  own: boolean
  /** Web pages and programs it may use with its own hands. */
  pages: boolean
  programs: boolean
  /** It was set up for the calendar and the files of Google. */
  google: boolean
}

type Words = (string | null | undefined)[]

// One thing Aibo can do. The name and the arguments have to explain themselves: of a tool that is
// not `always` there, the agent sees nothing but the name until it looks closer or a skill brings
// it along.
export type Tool<A extends z.ZodType = z.ZodType> = {
  /** What it does and when it is right, in as few words as that takes. For the model, in English. */
  description: string | ((place: Place, role: Role) => string)
  args: A
  /** Whose hand it is for. Without this everybody has it. */
  roles?: Role[]
  /** It lays something new on the canvas. For whoever makes that, a place is kept there. */
  lays?: true
  /** It looks something up. Whoever talks has often answered before that, just to be sure. */
  looks?: true
  /** Part of nearly every conversation, or so long to write that no first try may be lost to how it is
   * called. The agent has it at hand from the first word on. */
  always?: true
  /** It does nothing without an open project. */
  needs?: 'project'
  /** It is not there at all where this is missing. */
  with?: keyof Place
  /** It makes no sense while nobody is there: to answer, or in front of the screen. */
  facing?: 'person' | 'screen'
  /** It is about what belongs to the user alone, and stays closed while others read along. */
  own?: true
  /** What the person reads while it is at work. Nothing when it is not worth a word. */
  doing?: string | ((args: z.output<A>) => string | undefined)
  /** What it works on, beside that. */
  about?: (args: z.output<A>) => string | undefined
  /** Others get to see what it writes. Before that the person is asked where it may hold something
   * only they could see (confided.ts). */
  shows?: {
    words: (args: z.output<A>, run: Running) => Words | Promise<Words>
    /** The room it goes to. Without one everybody in the project sees it. */
    room?: (run: Running, args: z.output<A>) => Promise<Pick<Room, 'id' | 'name' | 'kind'> | undefined>
    /** Files that go along. */
    files?: (run: Running, args: z.output<A>) => Promise<(Found | undefined)[]>
  }
  run: (run: Running, args: z.output<A>, id: string) => Promise<Observation>
}
export const tool = <A extends z.ZodType>(spec: Tool<A>): Tool<A> => spec
export type Tools = Record<string, Tool<any>>

export const refused = (message: string, data?: unknown): Observation => ({
  status: 'refused',
  message,
  ...(data === undefined ? {} : { data })
})

/** Something came out of it. The answer leads there. */
export function made(run: Running, links: AssistantLink[]) {
  run.last = links.length === 1 ? links[0] : undefined
  run.touched.push(...links)
  for (const link of links) run.work.output(link)
}
/** A document that a next request may carry on. */
export function carry(run: Running, id: string, title: string) {
  run.entry.pages = [{ id, title }, ...run.entry.pages.filter((x) => x.id !== id)].slice(0, 5)
}
/** Shows what was made. A document Aibo wrote unfolds on the canvas, unless the person is in it
 * already. */
export function reveal(run: Running, link: AssistantLink, unfold = false) {
  run.input.emit?.({
    type: 'show',
    made: true,
    link:
      unfold && link.kind === 'document' && run.input.subject?.kind !== 'document'
        ? { kind: 'board', projectId: link.projectId, id: link.id, label: link.label }
        : link
  })
}

/** A new document goes to the bin again while nobody wrote in it. */
export async function undoCreation(ctx: Context, run: Running, id: string) {
  const { a, p } = run
  const now = async () => {
    const row = await ctx.db.one<{ title: string | null; text: string }>(sql`
      SELECT d.title,COALESCE(d.plain_text,b.payload_json) AS text FROM board_cards b
      LEFT JOIN project_documents d ON d.card_id=b.id
      WHERE b.id=${id} AND b.project_id=${p} AND b.removed_at IS NULL AND d.archived_at IS NULL`)
    // The editor sets marks of its own when it opens a page. Only the words count.
    return row && [row.title ?? '', row.text.replace(/[^\p{L}\p{N}]+/gu, '')].join('\n')
  }
  const first = await now()
  if (!first) return
  run.undoable({
    what: tr('Document'),
    ids: [id],
    verb: tr('created'),
    async back() {
      const left = await now()
      if (!left) return
      if (left !== first) fail(409, 'edit_conflict')
      await moveCards(ctx, a, p, [id], false)
      await deeds(ctx, a).drop(id)
      run.entry.pages = run.entry.pages.filter((page) => page.id !== id)
    }
  })
}
