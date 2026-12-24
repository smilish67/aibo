import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { encode, Kind, linksIn, NoteInput, PageTitle } from './note.ts'

// What a night did to the memory, so that it can be shown in the morning and taken back.

const fields = {
  op: z.enum(['save', 'archive']),
  title: z.string(),
  /** The entries it rests on, or in a few words why. */
  because: z.string(),
  before: z.string().optional(),
  after: z.string().optional()
}
const Change = z
  .strictObject({
    ...fields,
    guess: z.boolean().optional(),
    /** The name of the file of a page that was put away. */
    file: z.string().optional(),
    /** The whole page as it was before the night. */
    was: z.string().optional()
  })
  .refine(({ before, was }) => before === undefined || was !== undefined)
export type Change = z.infer<typeof Change>
/** Earlier versions wrote down the parts of a page instead of the page. */
const Older = z.object({
  ...fields,
  kind: Kind.optional(),
  project: z.string().optional(),
  projectId: Id.optional(),
  seen: z.array(z.string()).optional(),
  was: z.object({ kind: Kind, home: z.object({ id: Id, name: z.string() }).nullable() }).optional()
})
const dated = '1970-01-01T00:00:00.000Z'
export const Dream = z.object({
  date: z.iso.date(),
  digest: z.string(),
  changes: z.array(
    Change.or(
      Older.transform(({ kind = 'fact', project, projectId, seen, was, ...change }): Change => {
        const home = was ? was.home : projectId ? { id: projectId, name: project ?? '' } : null
        return {
          ...change,
          ...(seen ? { guess: true } : {}),
          ...(change.before === undefined
            ? {}
            : {
                was: encode({
                  id: change.title,
                  title: change.title,
                  kind: was?.kind ?? kind,
                  project: home?.name,
                  projectId: home?.id,
                  created: dated,
                  updated: dated,
                  confirmed: false,
                  guess: !!seen?.length,
                  checked: false,
                  seen: seen ?? [],
                  body: change.before,
                  links: linksIn(change.before)
                })
              })
        }
      })
    )
  ),
  question: z
    .object({
      text: z.string(),
      note: NoteInput.extend({ title: PageTitle }),
      projectId: Id.optional(),
      project: z.string().optional(),
      /** What the person did that led to the question. */
      seen: z.array(z.string()).optional(),
      /** What is remembered so far, where the answer would change it. */
      was: z.string().optional(),
      status: z.enum(['pending', 'accepted', 'dismissed'])
    })
    .optional()
})
export type Dream = z.infer<typeof Dream>
