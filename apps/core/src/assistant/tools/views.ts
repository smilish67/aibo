import { z } from 'zod'
import { Label } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { fail } from '../../contract.ts'
import { readView, saveView, viewSize, withParts } from '../../desk/views.ts'
import { scrub } from '../../secrets.ts'
import type { Observation } from '../turn.ts'
import type { Running } from '../turn.ts'
import { made, refused, reveal, tool, type Shared } from './tool.ts'

const html = z.string().trim().min(1).max(200000)
const width = z.number().int().min(280).max(1400)
/** The words of a page, and what its script says. How it looks tells nobody anything. */
const wordsOf = (html = '') =>
  html
    .replace(/<style\b[^]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

/** What does nothing in a page that is closed off, with what to do about it. */
function vain(html: string) {
  const calls = ['alert', 'confirm', 'prompt'].filter(
    (name) =>
      new RegExp(`(?<![\\w$.])(?:window\\.)?${name}\\(`).test(html) &&
      !new RegExp(`(?:function|const|let|var)\\s+${name}\\b`).test(html)
  )
  const pages = ['iframe', 'object', 'embed'].filter((name) => new RegExp(`<${name}\\b`, 'i').test(html))
  return [
    calls.length && calls.join(' and ') + ' does nothing in a view. Ask on the page itself.',
    pages.length && pages.join(' and ') + ' stays empty in a view. Lead there with aibo.open({url}).'
  ]
    .filter(Boolean)
    .join(' ')
}

export const viewTools = ({ ctx }: Shared) => {
  /** It draws itself in the window of the person, and says how that went. */
  async function build(
    run: Running,
    id: string,
    next: { title: string; html: string; width?: number },
    former?: Awaited<ReturnType<typeof readView>>
  ): Promise<Observation> {
    const { a, p, input, views } = run
    await ctx.security.guard(a, {
      tier: 1,
      action: 'project.edit',
      projectId: p,
      label: tr('Making a view')
    })
    const { version, seen } = await saveView(ctx, a, p, id, next, input.signal)
    // Repairing what it has just built is nothing to take back.
    const begun = views.has(id)
    views.set(id, version)
    if (former && !begun)
      run.undoable({
        what: tr('View'),
        ids: [id],
        verb: tr('changed§document'),
        async back() {
          if ((await readView(ctx, a, p, id))?.version !== views.get(id)) fail(409, 'edit_conflict')
          const { title, html, width } = former
          await saveView(ctx, a, p, id, { title, html, width: width ?? undefined }, AbortSignal.abort())
        }
      })
    const link = { kind: 'board' as const, projectId: p, id, label: next.title }
    made(run, [link])
    reveal(run, link)
    const dead = vain(next.html)
    return {
      status: 'result',
      ...((seen?.problem || dead || seen?.unread?.length) && { flawed: true as const }),
      message: seen?.problem
        ? 'It is on the canvas but there was a problem. Repair it with edit_view.'
        : dead
          ? `It is on the canvas, but ${dead} Repair it with edit_view.`
          : seen?.unread?.length
            ? 'It is on the canvas, but not all of its writing can be read. Repair that with edit_view.'
            : seen
              ? 'It is on the canvas and drew without errors.'
              : 'It is on the canvas. No window has drawn it yet, so say it is there, not that it works.',
      data: { id, version, ...seen, ...(seen?.unread && { unread: seen.unread.map(scrub) }) }
    }
  }
  return {
    make_view: tool({
      always: true,
      with: 'pc',
      needs: 'project',
      roles: ['alone'],
      lays: true,
      doing: word('Making a view'),
      about: ({ title }) => title,
      shows: { words: ({ title, html }) => [title, wordsOf(html)] },
      description:
        'Build any screen the user can imagine and put it on the canvas: a board, a timeline, a map of ideas, a score sheet, a calculator, something nobody has seen yet. You write it as HTML with inline style and script. How it gets the data of the project, looks right and saves what the user enters is in the skill views: read that first.',
      args: z.strictObject({
        title: Label,
        html: html.describe('Body content with its style and script'),
        width: width.optional().describe('Default ' + viewSize.width)
      }),
      run: (run, args, id) => build(run, id, { ...args, html: withParts(args.html) })
    }),
    edit_view: tool({
      always: true,
      with: 'pc',
      needs: 'project',
      roles: ['make', 'alone'],
      doing: word('Changing the view'),
      about: ({ title }) => title,
      shows: {
        words: ({ title, changes = [], html }) => [title, ...changes.map((c) => c.new), wordsOf(html)]
      },
      description:
        'Change a view that is on the canvas, after reading it. Give changes for small edits, each old text exactly once in the source, or html to replace all of it. What the person saved in it stays.',
      args: z.strictObject({
        id: z.string().max(128),
        title: Label.optional(),
        changes: z
          .array(z.strictObject({ old: z.string().min(1), new: z.string() }))
          .max(40)
          .optional(),
        html: html.optional(),
        width: width.optional()
      }),
      async run(run, { id, changes = [], ...args }) {
        const now = await readView(ctx, run.a, run.p, id)
        if (!now) return refused('No such view on this canvas.')
        let html = args.html ? withParts(args.html) : now.html
        for (const change of changes) {
          const parts = html.split(change.old)
          if (parts.length !== 2)
            return refused(
              `Nothing changed. This text occurs ${parts.length - 1} times, not once: ${change.old.slice(0, 120)}`
            )
          html = parts.join(change.new)
        }
        return build(run, id, { title: args.title ?? now.title, html, width: args.width }, now)
      }
    })
  }
}
