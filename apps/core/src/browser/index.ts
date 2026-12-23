import { isIPv4 } from 'node:net'
import { randomUUID } from 'node:crypto'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { challengeTtlMs, Id, TabSpace } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Module, type Actor, type Context } from '../contract.ts'
import { access, projectKeys, projectRoot, audience, lockProject } from '../desk/access.ts'
import { getTabs, saveTabs, anchor, createAnchor, changeStatus } from '../desk/tabs.ts'
import type { Answer } from '../assistant/grounding.ts'
import { membership } from '../security/identity.ts'
import { scrub } from '../assistant/model.ts'
import { embedded, operator } from '../desktop/host.ts'
import { getArea } from '../desk/areas.ts'
import { pagesOnBoard } from '../desk/windows.ts'

type Session = {
  id: string
  actor: Actor
  context: BrowserContext
  page: Page
  projectId: string
  tabId: string
  anchorId: string
  url: string
  timer?: NodeJS.Timeout
  challengeId?: string
  state: 'loading' | 'ready' | 'challenge' | 'injected' | 'failed'
}
const form = z.strictObject({ tabId: Id, deviceId: Id.optional() })
type BrowserTools = {
  allowed: Set<string>
  verifyOwner: (actor: Actor) => Promise<void>
  open: (
    actor: Actor,
    projectId: string,
    anchorId: string,
    tabId: string,
    deviceId: string
  ) => Promise<{ title: string; challengeId?: string; needsLogin: boolean }>
}
const handlers = new WeakMap<Context, BrowserTools>()

// These places are handled by the shell, not by a page of the web.
const shellTabs = ['board', 'issues', 'channels']

function localAddress(ctx: Context, raw: string) {
  // This URL will be saved and restored. Accept a plain host and path only,
  // checking the supplied spelling before URL normalizes controls and dot segments.
  if (raw.length > 4096 || !URL.canParse(raw)) return
  const match = /^https?:\/\/(?:[\p{L}\p{N}.-]+|\[[:\da-f]+\])(?::\d+)?(\/.*)?$/iu.exec(raw)
  if (!match) return
  const url = new URL(raw)
  const address = ctx.app.server.address()
  const port = address && typeof address === 'object' ? String(address.port) : undefined
  // Match Electron's port exclusion on every host, including DNS aliases.
  if (
    url.href.length > 4096 ||
    (url.port && ['4310', '4317', port, process.env.PORT].includes(url.port))
  )
    return
  let path: string
  try {
    path = decodeURIComponent(match[1] ?? '/')
  } catch {
    return
  }
  if (
    !/^[/\p{L}\p{N}._~-]+$/u.test(path) ||
    /\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(path) ||
    /token|passw(?:or)?d|secret|credential|(?:api|private|access)[-_]?key/i.test(path) ||
    /\/(?:auth|oauth2?|logout|reset|invite|session|verify|code|bearer|key)(?:[./_-]|$)/i.test(path) ||
    /[a-z0-9_-]{32,}/i.test(path) ||
    // A canonical IPv4 host can resemble a separated six-digit code.
    // The URL never reaches the planner. Continue checking non-IP names and paths.
    (!isIPv4(url.hostname) && scrub(url.hostname) !== url.hostname) ||
    scrub(path) !== path
  )
    return
  return url
}

/** The companion opens pages for its own user, so ordinary queries are welcome. */
function pageAddress(ctx: Context, raw: string) {
  if (raw.length > 4096 || !URL.canParse(raw)) return
  const url = new URL(raw)
  const address = ctx.app.server.address()
  const port = address && typeof address === 'object' ? String(address.port) : undefined
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return
  if (url.port && ['4310', '4317', port, process.env.PORT].includes(url.port)) return
  return url
}
export const openPage = (ctx: Context, a: Actor, p: string, raw: string) =>
  localTab(ctx, a, p, raw, pageAddress)
/** A tab beside the one the person looks at, which stays where it is. */
export const addPage = (ctx: Context, a: Actor, p: string, raw: string) =>
  localTab(ctx, a, p, raw, pageAddress, true)

/** A file of the project folder as a tab in front of the person, coloured and with its changes. */
export async function openFile(ctx: Context, a: Actor, p: string, path: string): Promise<Answer> {
  if (!(await operator(ctx.db, a))) fail(403, 'operator_only')
  // The desktop keeps a file under a host name that can never exist.
  const url = 'http://folder.invalid/' + path.split(/[/\\]/).map(encodeURIComponent).join('/')
  await ctx.security.guard(a, {
    tier: 1,
    projectId: p,
    action: 'browser.tab',
    label: tr('Open a file as a tab')
  })
  return ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const space = await getTabs(tx, a, p)
    let tab = space.tabs.find((t) => t.kind === 'file' && t.url === url)
    if (!tab) {
      if (space.tabs.length >= 128)
        return { text: tr("There is no room for more tabs. Close one you don't use and ask again.") }
      tab = { id: randomUUID(), kind: 'file', url, title: path.split(/[/\\]/).pop()!.slice(0, 160) }
      space.tabs.push(tab)
    }
    space.activeTabId = tab.id
    await saveTabs(tx, a, p, TabSpace.parse(space))
    return { text: tr('Opened the file as a tab.'), target: { tabId: tab.id } }
  })
}

/** The pages a person has open in this project, in a tab or on the canvas. */
export async function pagesOf(ctx: Context, a: Actor, p: string) {
  const { tabs, activeTabId } = await getTabs(ctx.db, a, p)
  const canvas = await pagesOnBoard(ctx.db, a, p)
  const onCanvas = new Set(canvas.map((page) => page.id))
  const open = tabs.flatMap(({ id, url, title, kind, anchorId }) =>
    kind === 'web' && !anchorId && url && !shellTabs.includes(id)
      ? [{ id, url, title, front: id === activeTabId, canvas: onCanvas.has(id) }]
      : []
  )
  const inTabs = new Set(open.map((page) => page.id))
  return [
    ...open,
    ...canvas.flatMap((page) => (inTabs.has(page.id) ? [] : [{ ...page, front: false, canvas: true }]))
  ]
}
/** Takes a tab away again, unless the person is looking at it. */
export function dropPage(ctx: Context, a: Actor, p: string, id: string) {
  return ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const space = await getTabs(tx, a, p)
    const tabs = space.tabs.filter((t) => t.id !== id)
    if (tabs.length === space.tabs.length || space.activeTabId === id) return false
    await saveTabs(tx, a, p, TabSpace.parse({ ...space, tabs }))
    return true
  })
}
/** Where a page is now, for a tab that no window follows. */
export function movePage(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  { url, title }: { url: string; title: string }
) {
  return ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const space = await getTabs(tx, a, p)
    const tab = space.tabs.find((t) => t.id === id && t.kind === 'web')
    const name = title.trim().slice(0, 160) || new URL(url).hostname
    if (!tab || url.length > 4096 || (tab.url === url && tab.title === name)) return
    Object.assign(tab, { url, title: name })
    await saveTabs(tx, a, p, TabSpace.parse(space))
    return { url, title: name }
  })
}

async function localTab(
  ctx: Context,
  a: Actor,
  p: string,
  raw: string,
  accept = localAddress,
  quiet = false
): Promise<Answer> {
  if (!(await operator(ctx.db, a))) fail(403, 'operator_only')
  const url = accept(ctx, raw)
  if (!url)
    return {
      text: tr(
        "This address can't be opened. Send one ordinary outside HTTP or HTTPS address without credentials or a query."
      )
    }
  await ctx.security.guard(a, {
    tier: 1,
    projectId: p,
    action: 'browser.tab',
    label: tr('Open a web tab on this PC')
  })
  return ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const current = await membership(tx, a, a.workspaceId, true, p)
    if (!(await operator(tx, current))) fail(403, 'operator_only')
    if (!(await tx.one(sql`SELECT id FROM projects WHERE id=${p} AND archived_at IS NULL`)))
      fail(404, 'project_not_found')
    if (a.areaId && a.areaId !== 'main' && !(await getArea(tx, a, p, a.areaId)))
      fail(404, 'area_not_found')
    const space = await getTabs(tx, a, p)
    const existing = space.tabs.find((t) => {
      if (t.kind !== 'web' || t.anchorId || shellTabs.includes(t.id)) return false
      return t.url && URL.canParse(t.url) && new URL(t.url).href === url.href
    })
    const tabId = existing?.id ?? randomUUID()
    if (!existing) {
      if (space.tabs.length >= 128)
        return { text: tr("There is no room for more tabs. Close one you don't use and ask again.") }
      space.tabs.push({ id: tabId, kind: 'web', url: url.href, title: url.hostname.slice(0, 160) })
    }
    if (!quiet) space.activeTabId = tabId
    await saveTabs(tx, a, p, TabSpace.parse(space))
    return {
      text: existing ? tr('Chose the web tab that is open.') : tr('Added a web tab on this PC.'),
      target: { tabId }
    }
  })
}

/** The web tool resolves a numbered reference from the current turn before calling here. */
export async function browse(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  raw: string
): Promise<Answer> {
  const tools = handlers.get(ctx)
  if (tools && embedded()) return localTab(ctx, a, p, raw)
  if (!tools?.allowed.size)
    return {
      text: tr(
        'The server has no address for a browser worker. You can open the web yourself in the + menu of the tabs.'
      )
    }
  await tools.verifyOwner(a)
  // Check the original authority too. URL drops empty userinfo and blob: can
  // inherit an allowlisted origin without being a navigable HTTP(S) address.
  const u = raw.length <= 4096 ? URL.parse(raw) : null
  if (
    !u ||
    !/^https?:\/\/[^/@?#\\]+(?:\/|$)/i.test(raw) ||
    /[?#\\\s\p{Cc}]/u.test(raw) ||
    u.username ||
    u.password ||
    u.href.length > 4096
  )
    return { text: tr('Use a web address without sign-in details or search parameters.') }
  if (!tools.allowed.has(u.origin))
    return { text: tr("The browser worker may not open this site, so I didn't.") }
  const tabId = 'web-' + id
  await ctx.security.guard(a, {
    tier: 1,
    projectId: p,
    action: 'browser.tab',
    label: tr('Open a web tab in the session')
  })
  const current = await getTabs(ctx.db, a, p)
  if (current.tabs.length >= 128 && !current.tabs.some((t) => t.id === tabId))
    return { text: tr("There is no room for more tabs in the project. Close one you don't use first.") }
  const entry = await createAnchor(
    ctx,
    a,
    p,
    {
      title: tr('Look at a web page'),
      goalPrompt: tr('Looks at a page of an allowed site and whether it needs a login.')
    },
    id
  )
  await ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const space = await getTabs(tx, a, p)
    const prior = space.tabs.find((t) => t.id === tabId)
    if (prior && (prior.anchorId !== id || prior.url !== u.href || prior.kind !== 'web'))
      fail(409, 'idempotency_conflict')
    if (!prior)
      space.tabs.push({
        id: tabId,
        kind: 'web',
        url: u.href,
        title: u.hostname.slice(0, 160),
        anchorId: id
      })
    space.activeTabId = tabId
    await saveTabs(tx, a, p, TabSpace.parse(space))
  })
  const opened = await tools.open(a, p, entry.id, tabId, a.deviceId)
  if (opened.needsLogin || opened.challengeId) {
    if (opened.needsLogin) await changeStatus(ctx, a, p, id, 'waiting_approval')
    await ctx.security.publish(audience(a), {
      type: 'anchor:takeover',
      projectId: p,
      anchorId: id,
      tabId,
      url: u.href
    })
    return {
      anchorId: id,
      text: opened.challengeId
        ? tr('A sign-in code is needed. See the request in the inbox or the briefing on this device.')
        : tr('Opened the login page. Log in yourself in the tab, then give control back.')
    }
  }
  return {
    anchorId: id,
    text: tr('Looked at the page “{title}” in the browser.', { title: opened.title }),
    target: { tabId }
  }
}
const passcode = 'input[autocomplete="one-time-code"]:visible:not([disabled]):not([readonly])'
function origins() {
  const list = (process.env.AIBO_BROWSER_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return new Set(
    list.map((item) => {
      const u = new URL(item)
      if (
        u.username ||
        u.password ||
        u.search ||
        u.hash ||
        u.pathname !== '/' ||
        !(
          u.protocol === 'https:' ||
          (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))
        )
      )
        throw Error('Browser entries require an exact trusted HTTPS origin or loopback test origin')
      return u.origin
    })
  )
}
function pageUrl(raw: string, allowed: Set<string>) {
  const url = z
    .url({ protocol: /^https?$/ })
    .max(4096)
    .parse(raw)
  const parsed = new URL(url)
  if (parsed.username || parsed.password || !allowed.has(parsed.origin))
    fail(403, 'browser_origin_denied')
  return parsed
}
async function inject(page: Page, expected: string, bytes: Uint8Array) {
  if (page.url() !== expected) fail(409, 'page_changed')
  const stream = Array.from(bytes)
  try {
    await page.locator(passcode).evaluate(
      (node, { values, expected }) => {
        try {
          if (
            !(node instanceof HTMLInputElement) ||
            location.href !== expected ||
            !node.isConnected ||
            node.readOnly ||
            node.disabled
          )
            throw Error('changed')
          if (node.form?.action && new URL(node.form.action).origin !== location.origin)
            throw Error('external')
          if (node.value || values.length !== 6 || values.some((v) => v < 48 || v > 57))
            throw Error('invalid')
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
          set.call(node, String.fromCharCode(...values))
          // Allow approved same-origin forms to consume the event synchronously. Never
          // mirror this input to an LLM, terminal, screenshot, console or session log.
          try {
            node.dispatchEvent(new Event('input', { bubbles: true }))
            node.dispatchEvent(new Event('change', { bubbles: true }))
            if (
              node.form?.hasAttribute('data-aibo-verify') &&
              node.form.method === 'post' &&
              new URL(node.form.action).origin === location.origin
            )
              node.form.requestSubmit()
          } finally {
            set.call(node, '')
          }
        } finally {
          values.fill(0)
        }
      },
      { values: stream, expected },
      { timeout: 2500 }
    )
  } finally {
    bytes.fill(0)
    stream.fill(0)
  }
}

export const installBrowser: Module = async (ctx) => {
  const { app, db } = ctx
  const allowed = origins()
  const active = new Map<string, Session>()
  const starting = new Set<string>()
  let browser: Promise<Browser> | undefined
  const close = async (session: Session) => {
    clearTimeout(session.timer)
    if (active.get(session.anchorId) === session) active.delete(session.anchorId)
    await session.context.close().catch(() => {})
  }
  app.addHook('preClose', async () => {
    await Promise.all([...active.values()].map(close))
    if (browser) await browser.then((b) => b.close()).catch(() => {})
  })
  function start() {
    if (!browser) {
      browser = chromium
        .launch({
          headless: true,
          executablePath: process.env.AIBO_CHROMIUM_PATH || undefined,
          args: ['--disable-background-networking', '--no-first-run', '--disable-sync']
        })
        .then((b) => {
          b.on('disconnected', () => {
            browser = undefined
          })
          return b
        })
        .catch(() => {
          browser = undefined
          return fail(503, 'browser_unavailable')
        })
    }
    return browser
  }
  async function verifyOwner(actor: Actor) {
    const operator = await db.one(sql`SELECT id FROM users ORDER BY created_at,id LIMIT 1`)
    if (actor.role !== 'owner' || actor.user.id !== operator?.id) fail(403, 'operator_only')
  }
  app.get(projectRoot + '/devices', async (req) => {
    const { actor } = await access(ctx, req)
    const rows = await db.rows<{
      id: string
      createdAt: string
    }>(sql`SELECT device_id AS id,created_at AS "createdAt" FROM auth_sessions
      WHERE user_id=${actor.user.id} AND expires_at>${new Date().toISOString()} ORDER BY created_at DESC`)
    return rows.map((row) => ({ ...row, current: row.id === actor.deviceId }))
  })
  const path = projectRoot + '/anchors/:anchorId/browser'
  app.get(path, async (req) => {
    const { actor, projectId } = await access(ctx, req)
    const { anchorId } = projectKeys.extend({ anchorId: Id }).parse(req.params)
    const session = active.get(anchorId)
    if (!session || session.projectId !== projectId || session.actor.user.id !== actor.user.id)
      fail(404, 'unknown_browser')
    return { sessionId: session.id, tabId: session.tabId, state: session.state }
  })
  app.post(path, async (req) => {
    const { actor, projectId } = await access(ctx, req)
    const { anchorId } = projectKeys.extend({ anchorId: Id }).parse(req.params)
    const { tabId, deviceId = actor.deviceId } = form.parse(req.body)
    return open(actor, projectId, anchorId, tabId, deviceId)
  })
  async function open(
    actor: Actor,
    projectId: string,
    anchorId: string,
    tabId: string,
    deviceId: string
  ) {
    await verifyOwner(actor)
    const row = await anchor(db, actor, projectId, anchorId)
    if (row.status === 'archived' || row.status === 'completed') fail(409, 'anchor_closed')
    if (!allowed.size) fail(503, 'browser_unavailable')
    const current = async () =>
      (await getTabs(db, actor, projectId)).tabs.find(
        (t) => t.id === tabId && t.kind === 'web' && t.anchorId === anchorId
      )?.url
    const persistedUrl = (await current()) ?? fail(404, 'unknown_tab')
    const url = pageUrl(persistedUrl, allowed)
    const now = new Date().toISOString()
    if (
      !(await db.one(
        sql`SELECT 1 FROM auth_sessions WHERE user_id=${actor.user.id} AND device_id=${deviceId} AND expires_at>${now}`
      ))
    )
      fail(403, 'invalid_device')
    if (
      starting.has(anchorId) ||
      (await db.one(
        sql`SELECT 1 FROM auth_challenges WHERE anchor_id=${anchorId} AND consumed_at IS NULL AND expires_at>${now}`
      ))
    )
      fail(409, 'challenge_pending')
    if (starting.size + active.size >= 5 && !active.has(anchorId)) fail(429, 'browser_busy')
    starting.add(anchorId)
    let isolated: BrowserContext | undefined
    let session: Session | undefined
    try {
      const prior = active.get(anchorId)
      if (prior) await close(prior)
      await ctx.security.guard(actor, {
        tier: 0,
        action: 'browser.read',
        label: tr('Open browser'),
        projectId
      })
      isolated = await (
        await start()
      ).newContext({
        acceptDownloads: false,
        serviceWorkers: 'block',
        permissions: [],
        viewport: { width: 1120, height: 760 }
      })
      const page = await isolated.newPage()
      isolated.on('page', (another) => {
        if (another !== page) void another.close().catch(() => {})
      })
      session = {
        id: randomUUID(),
        context: isolated,
        page,
        actor,
        anchorId,
        projectId,
        tabId,
        state: 'loading',
        url: url.href
      }
      const live = session
      active.set(anchorId, session)
      await isolated.routeWebSocket('**/*', (socket) => socket.close())
      await isolated.route('**/*', (route) => {
        const request = route.request()
        const u = new URL(request.url())
        if (
          u.origin !== url.origin ||
          u.password ||
          u.username ||
          (!['GET', 'HEAD'].includes(request.method()) &&
            !(live.state === 'injected' && request.method() === 'POST'))
        )
          return route.abort()
        return route.continue()
      })
      const response = await page
        .goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15000 })
        .catch(() => fail(502, 'browser_unreachable'))
      if (!response?.ok() || new URL(page.url()).origin !== url.origin) fail(502, 'browser_unreachable')
      const title = scrub((await page.title()).slice(0, 140)) || url.hostname
      session.state = 'ready'
      const field = page.locator(passcode)
      await field
        .first()
        .waitFor({ state: 'visible', timeout: 2000 })
        .catch(() => {})
      if ((await field.count()) === 1) {
        const expected = page.url()
        const label = tr('Enter the sign-in code · {host}', { host: url.host.slice(0, 126) })
        if ((await current()) !== persistedUrl) fail(409, 'tab_changed')
        await changeStatus(ctx, actor, projectId, anchorId, 'waiting_approval')
        session.state = 'challenge'
        session.challengeId = await ctx.security.challenge(actor, {
          projectId,
          anchorId,
          deviceId,
          label,
          inject: async (bytes) => {
            try {
              if (
                active.get(anchorId) !== live ||
                live.state !== 'challenge' ||
                (await current()) !== persistedUrl
              )
                fail(409, 'tab_changed')
              await membership(db, actor, actor.workspaceId, true, projectId)
              live.state = 'injected'
              await inject(page, expected, bytes)
              await changeStatus(ctx, actor, projectId, anchorId, 'active')
              await ctx.security.publish(audience(actor), {
                type: 'auth:notice',
                label: tr('Entered the sign-in code. See the result in the browser.')
              })
            } catch (error) {
              live.state = 'failed'
              throw error
            }
          }
        })
      }
      session.timer = setTimeout(() => void close(live), challengeTtlMs + 5000)
      session.timer.unref()
      const needsLogin =
        !session.challengeId && (await page.locator('input[type="password"]:visible').count()) > 0
      return { sessionId: session.id, title, challengeId: session.challengeId, needsLogin }
    } catch (error) {
      if (session) await close(session)
      else if (isolated) await isolated.close().catch(() => {})
      throw error
    } finally {
      starting.delete(anchorId)
    }
  }
  handlers.set(ctx, { allowed, verifyOwner, open })
}
