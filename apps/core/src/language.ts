import '@aibo/words/all'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { everyWay, isLanguage, language, languages, speak, tr, type Language } from '@aibo/words'
import { sql, type Database } from '../db/connect.ts'
import type { Context } from './contract.ts'
import { embedded } from './desktop/host.ts'
import { pcOf } from './desktop/pc.ts'

// Everyone starts in English and chooses from there. The app on someone's PC speaks one language:
// in its window, on the phone, in notifications and in what Aibo writes while nobody looks. A
// hosted server talks to many people, so there every browser says which one it wants.
const asked = new AsyncLocalStorage<Language>()
const first = () => (isLanguage(process.env.AIBO_LANGUAGE) ? process.env.AIBO_LANGUAGE : 'en')
let ours: Language = first()
speak(() => asked.getStore() ?? ours)

/** For work that belongs to a request but does not arrive with it, such as a call of Aibo's tools. */
export const inLanguage = <T>(wanted: Language, work: () => T) => asked.run(wanted, work)

const cookie = 'aibo-language'
/** Where the app's own windows read it, before Core is there. */
const place = (dataRoot: string) => join(resolve(dataRoot), 'language')
function chosen(dataRoot: string) {
  try {
    const kept = readFileSync(place(dataRoot), 'utf8').trim()
    if (isLanguage(kept)) return kept
  } catch {
    // Nobody has chosen yet.
  }
}
async function keep(dataRoot: string, wanted: Language) {
  await mkdir(resolve(dataRoot), { recursive: true, mode: 0o700 })
  const tmp = place(dataRoot) + '.' + randomUUID()
  await writeFile(tmp, wanted + '\n', { mode: 0o600 })
  await rename(tmp, place(dataRoot))
}
function fromBrowser({ headers }: FastifyRequest) {
  const kept = /(?:^|;\s*)aibo-language=([a-z]+)(?:;|$)/.exec(headers.cookie ?? '')?.[1]
  return isLanguage(kept) ? kept : undefined
}
/** What the app named on the first day, and nobody has named since, follows the language. */
async function nameAnew(db: Database) {
  await db.transaction(async (tx) => {
    for (const old of everyWay('Me'))
      await tx.rows(
        sql`UPDATE users SET name=${tr('Me')} WHERE name=${old} AND email LIKE '%@pc.invalid'`
      )
    for (const old of everyWay('My workspace'))
      await tx.rows(sql`UPDATE workspaces SET name=${tr('My workspace')} WHERE name=${old}`)
    // Memories know a project by its name, so one that was worked in keeps it.
    for (const old of everyWay('My work'))
      await tx.rows(sql`UPDATE projects SET name=${tr('My work')} WHERE name=${old}
        AND NOT EXISTS (SELECT 1 FROM board_cards c WHERE c.project_id=projects.id)
        AND NOT EXISTS (SELECT 1 FROM issues i WHERE i.project_id=projects.id)`)
  })
}

/** For the app on someone's PC, from a page of it or because they told Aibo. */
export async function changeLanguage(ctx: Context, wanted: Language) {
  await keep(ctx.dataRoot, wanted)
  ours = wanted
  await nameAnew(ctx.db)
  pcOf(ctx)?.send({ op: 'language', language: wanted })
}
/** Every open page comes back at once and sees that it is out of date. */
export function callPages(ctx: Context) {
  for (const socket of ctx.app.websocketServer.clients) socket.close(1012)
}

export function installLanguage(ctx: Context) {
  const { app, dataRoot } = ctx
  ours = (embedded() && chosen(dataRoot)) || first()
  app.addHook('onRequest', (req, reply, done) => {
    const next = () => {
      // A page that was opened in another language sees here that it is out of date.
      if (req.url.startsWith('/api/')) reply.header('Content-Language', language())
      done()
    }
    // On a PC what a request has started, such as a long conversation, follows a later change.
    const theirs = embedded() ? undefined : fromBrowser(req)
    if (theirs) asked.run(theirs, next)
    else next()
  })
  app.get('/api/language', async (req) => ({
    language: language(),
    chosen: isLanguage(process.env.AIBO_LANGUAGE) || !!(embedded() ? chosen(dataRoot) : fromBrowser(req))
  }))
  app.put('/api/language', async (req, reply) => {
    const { language: wanted } = z
      .strictObject({ language: z.enum(Object.keys(languages) as [Language, ...Language[]]) })
      .parse(req.body)
    if (embedded()) {
      await ctx.security.principal(req)
      await changeLanguage(ctx, wanted)
      callPages(ctx)
    } else {
      const secure = process.env.PUBLIC_ORIGIN?.startsWith('https:') ? '; Secure' : ''
      reply.header('Set-Cookie', `${cookie}=${wanted}; Path=/; SameSite=Lax; Max-Age=31536000${secure}`)
    }
    reply.header('Content-Language', wanted)
    return { language: wanted }
  })
}
