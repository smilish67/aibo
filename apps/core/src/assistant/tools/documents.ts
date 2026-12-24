import { z } from 'zod'
import { Label } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { sql } from '../../../db/connect.ts'
import type { Context } from '../../contract.ts'
import { visibleCard } from '../../desk/board.ts'
import { createDocument } from '../../desk/documents.ts'
import { membership } from '../../security/identity.ts'
import { changeDocument } from '../edit-document.ts'
import { scrub } from '../../secrets.ts'
import { lasting } from '../page-preview.ts'
import type { Running } from '../turn.ts'
import { candidates, plain } from './things.ts'
import { carry, made, refused, reveal, tool, undoCreation, type Shared } from './tool.ts'

const text = z.string().trim().min(1).max(60000)

/** The documents of this project that are open to everybody who is in it. */
export const openDocuments = (ctx: Context, { a, p }: Pick<Running, 'a' | 'p'>) =>
  ctx.db.rows<{ id: string; title: string; mode: 'page' | 'edgeless' }>(sql`
    SELECT d.card_id AS id,d.title,d.default_mode AS mode FROM project_documents d
    JOIN board_cards b ON b.id=d.card_id WHERE b.project_id=${p} AND b.card_type='material'
    AND b.personal=0 AND b.removed_at IS NULL AND d.archived_at IS NULL AND ${visibleCard(a)}
    ORDER BY d.updated_at DESC,d.card_id`)

/** A first heading that only says the title again would stand there twice. */
function withoutTitle(markdown: string, title: string) {
  const heading = /^\s*#{1,6}[ \t]+(.*?)[ \t#]*(?:\n|$)/.exec(markdown)
  return heading && plain(heading[1]) === plain(title)
    ? markdown.slice(heading[0].length).replace(/^\s+/, '')
    : markdown
}

/** Where the person sees it, and what a next request may carry on. */
function arrived(
  run: Running,
  { id, title, mode }: { id: string; title: string; mode: 'page' | 'edgeless' }
) {
  const link = {
    kind: 'document' as const,
    projectId: run.p,
    id,
    mode,
    label: scrub(title) || tr('Untitled')
  }
  made(run, [link])
  carry(run, id, title)
  reveal(run, link, true)
}

export const documentTools = ({ ctx }: Shared) => ({
  write_document: tool({
    always: true,
    needs: 'project',
    roles: ['alone'],
    lays: true,
    doing: word('Writing a document'),
    about: ({ title }) => title,
    shows: { words: ({ title, text }) => [title, text] },
    description:
      'Write a new document. It unfolds on the canvas in front of the user, who can go on writing in it. Only for something that has no document yet. Write it for whoever will read it: when it is meant for somebody else, your doubts, your sources and what is still to be cleared up go to the user in your answer and not into the text.',
    args: z.strictObject({ title: Label, text: text.describe('Markdown, without the title') }),
    async run(run, args, callId) {
      const { a, p, entry } = run
      if ([args.title, args.text].some((value) => scrub(value) !== value))
        return refused('Nothing was made. This looks like it holds a secret.')
      await membership(ctx.db, a, a.workspaceId, true, p)
      const there = (await openDocuments(ctx, run)).find((d) => plain(d.title) === plain(args.title))
      if (there)
        return refused(
          `Nothing was made. There is a document “${scrub(there.title)}” already (${there.id}). Change that one with edit_document.`
        )
      await ctx.security.guard(a, {
        tier: 1,
        action: 'document.edit',
        projectId: p,
        label: tr('Create document')
      })
      const markdown = withoutTitle(await lasting(args.text), args.title)
      const doc = await createDocument(ctx, a, p, { title: args.title, markdown }, callId)
      await undoCreation(ctx, run, doc.id)
      entry.read.set(doc.id, doc.revision)
      arrived(run, doc)
      return {
        status: 'result',
        message:
          `The document “${scrub(doc.title)}” is written` +
          (run.input.apart ? '.' : ' and in front of the user.'),
        data: { id: doc.id, title: scrub(doc.title) }
      }
    }
  }),
  edit_document: tool({
    always: true,
    needs: 'project',
    doing: word('Changing the document'),
    about: ({ document }) => document,
    shows: {
      words: ({ title, changes = [], add, text }) => [title, ...changes.map((c) => c.new), add, text]
    },
    description:
      'Change a document that is there, after reading it. Give changes for what is different, several at once, and add for what comes at the end. What you do not name stays as it is, also what the user wrote.',
    args: z.strictObject({
      document: z.string().trim().min(1).max(300).describe('Title or id'),
      changes: z
        .array(z.strictObject({ old: z.string().min(1).max(16000), new: z.string().max(16000) }))
        .max(30)
        .optional()
        .describe('Each old text stands there exactly once, letter for letter as you read it'),
      add: text.optional(),
      title: Label.optional().describe('Another title'),
      text: text.optional().describe('Everything anew. Only when nearly nothing stays')
    }),
    async run(run, { document, changes, ...rest }) {
      const { a, p, entry } = run
      const wanted = { ...rest, ...(changes?.length ? { changes } : {}) }
      if (!Object.keys(wanted).length)
        return refused('Nothing was changed. Give changes, add, title or text.')
      if (wanted.changes && wanted.text !== undefined)
        return refused('Nothing was changed. Give either changes or the whole text, not both.')

      const documents = await openDocuments(ctx, run)
      const byId = documents.filter((d) => d.id === document)
      const found = byId.length ? byId : documents.filter((d) => plain(d.title) === plain(document))
      const named = (all: typeof documents) =>
        candidates(all.map((d) => ({ kind: 'document', id: d.id, name: scrub(d.title) }))).join(', ')
      if (found.length > 1)
        return refused(`Several documents are called that. Say which by its id: ${named(found)}`)
      if (!found.length) {
        const near = documents.filter((d) => plain(d.title).includes(plain(document)))
        const there = named((near.length ? near : documents).slice(0, 12))
        return refused(
          there
            ? `There is no document “${document}” here. There is: ${there}`
            : 'There is no document in this project yet.'
        )
      }
      const [{ id }] = found
      const { title } = wanted
      if (title && documents.some((d) => d.id !== id && plain(d.title) === plain(title)))
        return refused(
          `Nothing was changed. Another document is called “${title}” already. Take a different title.`
        )
      if (wanted.text !== undefined) wanted.text = withoutTitle(wanted.text, title ?? found[0].title)
      for (const change of wanted.changes ?? []) change.new = await lasting(change.new)
      if (wanted.add !== undefined) wanted.add = await lasting(wanted.add)
      if (wanted.text !== undefined) wanted.text = await lasting(wanted.text)

      const result = await changeDocument(ctx, a, p, id, wanted, {
        undoable: run.undoable,
        read: entry.read.get(id)
      })
      if ('refused' in result) return refused(result.refused)
      entry.read.set(id, result.revision)
      const data = { id, title: scrub(result.title) }
      if (!result.saved) {
        run.met.push({ kind: 'document', projectId: p, id, mode: result.mode, label: data.title })
        return { status: 'result', message: 'It was like that already. Nothing was saved.', data }
      }
      arrived(run, result)
      return { status: 'result', message: `“${data.title}” is changed and saved.`, data }
    }
  })
})
