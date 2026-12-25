import { z } from 'zod'
import type { AssistantLink } from '@aibo/protocol'
import { tr, word } from '@aibo/words'
import { sql } from '../../../db/connect.ts'
import { lockProject } from '../../desk/access.ts'
import { getTabs, saveTabs } from '../../desk/tabs.ts'
import { forPerson, pagesOfFolders } from '../../desktop/folder-pages.ts'
import { workSessions } from '../../desktop/work-sessions.ts'
import { digest } from '../../security/identity.ts'
import { filesNamed } from '../app-files.ts'
import type { Progress } from '../progress.ts'
import type { Observation, Running } from '../turn.ts'
import { candidates, linkTo, thingsBy, type Thing } from './things.ts'
import { refused, tool, type Shared } from './tool.ts'

/** The parts of the app a person can go to. */
export const places = [
  'canvas',
  'today',
  'issues',
  'channels',
  'search',
  'arcadia',
  'studio',
  'terminal',
  'settings',
  'voice_settings',
  'character_settings',
  'agent_settings'
] as const
type Place = (typeof places)[number]

const scheme = /^https?:\/\//i
/** Somebody typed it without the scheme: a host with a top level name, an address or this computer. */
const bare = /^(localhost|(\d{1,3}\.){3}\d{1,3}|([\p{L}\p{N}-]+\.)+\p{L}{2,})(:\d{1,5})?([/?#]\S*)?$/iu

/** The way browsers write that somebody wants to read a page as it is written. */
const asText = /^view-source:/i

// Whoever went on to something else keeps their screen, and finds it beside Aibo.
const shown: Observation = {
  status: 'displayed',
  message:
    'It is in front of the user, or right beside you if they have gone on to something else by now. They see it come up: unless they asked something about it, end with “…” alone.'
}
/** Whoever makes something beside the talk has nothing in front of the person until it is told. */
const comes: Observation = {
  status: 'result',
  message: 'The user gets to see it together with your last words, unless they are at something else.'
}
const said = (run: Running) => (run.input.apart?.making ? comes : shown)
/** A page only goes on when the person has done their part. */
const handedOver = {
  login:
    'The page is in front of the user and asks them to log in. They do that there themself and give control back afterwards.',
  code: 'The page asks for a sign-in code. The request for it waits under “Today”, where the user enters it.'
}
const noProject = () => refused('Open or create a project first.')

function open(run: Running, link: AssistantLink) {
  run.last = link
  run.met.push(link)
  run.input.emit?.({ type: 'show', link })
  return said(run)
}

export const showTools = ({ ctx }: Shared) => {
  type Tab = Omit<Extract<Progress, { type: 'tab'; quiet?: never }>, 'type' | 'tabId'>
  async function openTab(run: Running, tabId: string, more: Tab = {}) {
    const { tabs } = await getTabs(ctx.db, run.a, run.p)
    const tab = tabs.find(({ id }) => id === tabId)
    run.input.emit?.({ type: 'tab', tabId, ...(tab && { title: tab.title }), ...more })
    return said(run)
  }
  async function place(run: Running, name: Place): Promise<Observation> {
    const { p } = run
    const settings = {
      settings: ['brain', tr('Aibo settings')],
      voice_settings: ['voice', tr('Voice settings')],
      character_settings: ['appearance', tr('Character on screen')],
      agent_settings: ['agents', tr('Session agents')]
    } as const
    const sections = {
      issues: tr('Issue'),
      channels: tr('Channel'),
      search: tr('Search everything'),
      arcadia: tr('Arcadia'),
      studio: tr('Character studio§title')
    }
    if (name === 'terminal') return terminal(run)
    if (name === 'canvas')
      return p ? open(run, { kind: 'board', projectId: p, label: tr('Project home') }) : noProject()
    if (name === 'today') return open(run, { kind: 'section', section: 'inbox', label: tr('Today') })
    if (name in settings) {
      const [page, label] = settings[name as keyof typeof settings]
      return open(run, { kind: 'settings', page, label })
    }
    const section = name as keyof typeof sections
    if (!p && ['issues', 'channels', 'search'].includes(section)) return noProject()
    return open(run, { kind: 'section', section, label: sections[section] })
  }

  async function terminal(run: Running): Promise<Observation> {
    const { a, p, input } = run
    if (!p) return noProject()
    const result = await input.terminal?.(a, p, input.signal)
    if (!result) return refused("The terminal can't be reached here.")
    if ('refused' in result) {
      const { tabs } = await getTabs(ctx.db, a, p)
      const terminals = tabs.filter((tab) => tab.kind === 'terminal')
      return refused(
        result.refused +
          (terminals.length > 1
            ? ' Open one by its id: ' + terminals.map((t) => `“${t.title}” (${t.id})`).join(', ')
            : '')
      )
    }
    // A shell that was just made on this PC still has to be started.
    return openTab(run, result.tabId, result.startShell ? { startShell: true } : {})
  }

  async function session(run: Running, id: string): Promise<Observation | undefined> {
    const { a, p } = run
    const work = workSessions(ctx)
    const found = (await work?.list(a, undefined, true))?.find((one) => one.id === id)
    if (found) {
      if (found.projectId !== p) return refused('That session is in another project.')
      return openTab(run, id, { session: true, title: found.title })
    }
    if (!p) return
    const known = await ctx.db.transaction(async (tx) => {
      await lockProject(tx, p)
      const space = await getTabs(tx, a, p)
      if (!space.tabs.some((tab) => tab.id === id && tab.kind === 'terminal')) return
      // The window only goes to a terminal that is in front here as well.
      await saveTabs(tx, a, p, { ...space, activeTabId: id })
      return true
    })
    if (known) return openTab(run, id)
  }

  async function page(run: Running, address: string): Promise<Observation> {
    const { a, p, input, work } = run
    if (!p) return refused('A browser tab needs an open project.')
    const { browse, pagesOf } = await import('../../browser/index.ts')
    // One request may open several pages. Each keeps its own when the request is sent again.
    const answer = await browse(ctx, a, p, digest(input.id + '\n' + address).slice(0, 32), address)
    if ('refused' in answer) return refused(answer.refused)
    work.page(address)
    const { tabId, waits } = answer
    if (waits) return { status: 'displayed', message: handedOver[waits] }
    const tab = (await pagesOf(ctx, a, p)).find(({ id }) => id === tabId)
    // Asked for on a phone, it only appears among the tabs of the PC.
    if (tab) input.emit?.({ type: 'tab', tabId, quiet: true, url: tab.url, title: tab.title })
    return openTab(run, tabId)
  }

  /** What a file of the folder says, with colours and its changes. */
  async function source(run: Running, path: string) {
    const { openFile } = await import('../../browser/index.ts')
    const answer = await openFile(ctx, run.a, run.p, path)
    return 'refused' in answer ? refused(answer.refused) : openTab(run, answer.tabId)
  }
  /** A file of the folder gets a tab. An upload is shown where it lies. */
  async function file(run: Running, { file }: Extract<Thing, { kind: 'file' }>) {
    const { a, p } = run
    if (file.own) return source(run, file.ref)
    const placed = p
      ? (await filesNamed(ctx, a, p, file.name)).find((one) => one.file.ref === file.ref)
      : undefined
    const label = file.name.slice(0, 240)
    if (placed?.card) return open(run, { kind: 'board', projectId: p, id: placed.card.id, label })
    if (file.message)
      return open(run, { kind: 'thread', id: file.message, label: '#' + file.channel!.name })
    const [issue] = placed?.issues ?? []
    if (issue) return open(run, { kind: 'issue', id: issue.id, label: issue.key })
    return refused(
      file.name + ' is not on the canvas, at an issue or in a channel. read gives you what it says.'
    )
  }

  /** What find names by id but the search by name does not take as one. */
  async function byId(run: Running, id: string): Promise<AssistantLink | undefined> {
    const { a, p } = run
    const project = await ctx.db.one<{ name: string }>(
      sql`SELECT name FROM projects WHERE id=${id} AND workspace_id=${a.workspaceId}
        AND archived_at IS NULL`
    )
    if (project) return { kind: 'project', projectId: id, label: project.name }
    const area = await ctx.db.one<{ name: string }>(
      sql`SELECT name FROM project_areas WHERE id=${id} AND project_id=${p} AND user_id=${a.user.id}`
    )
    if (area) return { kind: 'area', projectId: p, areaId: id, label: area.name }
  }

  async function thing(run: Running, ref: string): Promise<Observation> {
    const itself = run.input.apart?.making?.itself(ref)
    if (itself) return open(run, itself)
    if (scheme.test(ref)) return page(run, forPerson(ref))
    const own = await pagesOfFolders(ctx)?.find(run.folder, ref.replace(asText, ''))
    if (own && asText.test(ref)) return source(run, ref.replace(asText, ''))
    if (own) {
      const opened = await page(run, own.url)
      const other = ` Should they have meant its source, open “view-source:${ref}”.`
      return opened.status === 'refused' ? opened : { ...opened, message: opened.message + other }
    }
    const running = await session(run, ref)
    if (running) return running
    const { things, exact } = await thingsBy(ctx, run, ref)
    if (!exact && bare.test(ref))
      return page(run, (/^(localhost|127\.)/i.test(ref) ? 'http://' : 'https://') + ref)
    if (things.length > 1) {
      const all = candidates(things)
      return refused('Several things fit. Open one by its id: ' + all.join('; '), all)
    }
    const [found] = things
    if (found?.kind === 'file') return file(run, found)
    const link = found ? linkTo(found, run.p) : await byId(run, ref)
    if (link) return open(run, link)
    return refused(
      `Nothing here is called “${ref}”. find looks through issues, documents, views, messages, files, channels and projects; give the name or id it shows, or a web address.`
    )
  }

  return {
    open: tool({
      always: true,
      facing: 'screen',
      doing: word('Opening it'),
      about: ({ thing }) => (thing && URL.canParse(thing) ? new URL(thing).hostname : thing),
      description: ({ pc }, role) =>
        (role === 'make'
          ? 'Put something in front of the user together with your last words. Only when they said that they want to see it as soon as it is done, and never for your own reading. What lies on the canvas they have seen grow.'
          : 'Put something in front of the user because they want to see it, never for your own reading.') +
        ` Give thing: named as in read, or a web address, ${pc ? 'a session, ' : ''}another project. Or place: a part of the app.`,
      args: z.strictObject({
        thing: z.string().trim().min(1).max(4096).optional(),
        place: z.enum(places).optional()
      }),
      async run(run, args) {
        // Whoever names a thing wants that thing, whatever part of the app it is in.
        if (args.thing) return thing(run, args.thing)
        return args.place
          ? place(run, args.place)
          : refused('Nothing was opened. Say what: thing or place.')
      }
    })
  }
}
