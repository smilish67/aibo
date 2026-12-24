import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { deeds } from '../../arcadia/deeds.ts'
import { moveCards } from '../../desk/trash.ts'
import { arrange } from '../../desk/views.ts'
import { putWindow, shownPage } from '../../desk/windows.ts'
import { forPerson, pagesOfFolders } from '../../desktop/folder-pages.ts'
import { made, refused, reveal, tool, type Shared } from './tool.ts'

const site = (url: string) => new URL(url).hostname.replace(/^www\./, '')

export const canvasTools = ({ ctx }: Shared) => ({
  put_on_canvas: tool({
    with: 'pc',
    doing: word('Taking it out on the canvas'),
    description:
      'Take a session, a web page or a file of the project folder out onto the canvas as a window that stays live beside the cards, to keep an eye on it or to see things side by side. What is out already only comes into view. Give exactly one of the three.',
    args: z.strictObject({
      session: Id.optional().describe('Its id, from sessions'),
      url: z
        .url({ protocol: /^https?$/ })
        .max(4096)
        .optional(),
      file: z
        .string()
        .trim()
        .min(1)
        .max(4000)
        .optional()
        .describe('Path inside the project folder. An .html file is shown as the page it is')
    }),
    async run(run, { session, url, file }) {
      const { a, p } = run
      if (!p) return refused('Open or create a project first.')
      if ([session, url, file].filter(Boolean).length !== 1)
        return refused('Give exactly one of session, url and file.')
      await ctx.security.guard(a, {
        tier: 1,
        action: 'project.edit',
        projectId: p,
        label: tr('Taking it out on the canvas')
      })
      const own = file && (await pagesOfFolders(ctx)?.find(run.folder, file))
      const page = own || (url && { url: forPerson(url), title: site(url) })
      const card = await putWindow(
        ctx,
        a,
        p,
        session
          ? { window: 'session', refId: session }
          : page
            ? {
                ...{ window: 'page', refId: randomUUID(), ...page },
                ...(await shownPage(ctx, a, p, page.url))
              }
            : { window: 'file', path: file! }
      )
      const link = { kind: 'board' as const, projectId: p, id: card.id, label: card.title }
      made(run, [link])
      reveal(run, link)
      return {
        status: 'displayed',
        message:
          'It is on the canvas' +
          (run.input.apart ? '.' : ' in front of the user.') +
          (own ? ' Whenever its files change, it shows them anew by itself.' : '')
      }
    }
  }),
  arrange_canvas: tool({
    needs: 'project',
    doing: word('Tidying the canvas'),
    description:
      'Move and resize cards on the canvas: by topic, by time, side by side, whatever the user wants. Read canvas first for the ids, places and sizes. Leave 30 between cards. Keep the size of a card unless there is a reason.',
    args: z.strictObject({
      cards: z
        .array(
          z.strictObject({
            id: z.string().max(128),
            x: z.number().min(0).max(20000),
            y: z.number().min(0).max(20000),
            width: z.number().min(240).max(1400).optional(),
            height: z.number().min(100).max(1600).optional()
          })
        )
        .min(1)
        .max(200)
    }),
    async run(run, { cards }) {
      const { a, p } = run
      await ctx.security.guard(a, {
        tier: 1,
        action: 'project.edit',
        projectId: p,
        label: tr('Tidying the canvas')
      })
      const before = await arrange(ctx, a, p, cards)
      const after = new Map(
        before.map((was) => [was.id, { ...was, ...cards.findLast((c) => c.id === was.id) }])
      )
      run.undoable({
        what: tr('card'),
        ids: before.map((card) => card.id),
        verb: tr('moved'),
        back: () => arrange(ctx, a, p, before, after)
      })
      return {
        status: 'result',
        message: `Moved ${before.length} cards. Former places are in data.`,
        data: before
      }
    }
  }),
  put_away: tool({
    needs: 'project',
    doing: word('Clearing it off the canvas'),
    description:
      'Take cards of any kind off the canvas: documents, pictures, files, views, windows. They go into its bin and nothing is lost, so do not ask first when the user wants something gone. On your own, take away only what you made and nobody needs any more, never what the user brought or wrote. With back they return.',
    args: z.strictObject({
      cards: z.array(z.string().max(128)).min(1).max(200).describe('Card ids, from reading the canvas'),
      back: z.boolean().optional()
    }),
    async run(run, { cards, back = false }) {
      const { a, p, entry } = run
      await ctx.security.guard(a, {
        tier: 1,
        action: 'document.edit',
        projectId: p,
        label: back ? tr('Restore on the board') : tr('Delete from the board')
      })
      const mine = deeds(ctx, a)
      if (!back) for (const id of cards) await mine.look(id)
      const moved = await moveCards(ctx, a, p, cards, back)
      const ids = moved.map((card) => card.id)
      if (!back) for (const id of ids) await mine.drop(id)
      entry.pages = entry.pages.filter((page) => back || !ids.includes(page.id))
      if (!ids.length) return refused('None of these cards is there. Read the canvas again.')
      run.undoable({
        what: tr('card'),
        ids,
        verb: back ? tr('brought back') : tr('cleared away'),
        back: () => moveCards(ctx, a, p, ids, !back)
      })
      return { status: 'result', message: 'Done.', data: moved.map(({ id, title }) => ({ id, title })) }
    }
  })
})
