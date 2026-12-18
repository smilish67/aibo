import { randomUUID } from 'node:crypto'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { challengeTtlMs, Id } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { fail, type Module, type Actor } from '../contract.ts'
import { access, projectKeys, projectRoot, audience } from '../desk/access.ts'
import { getTabs, anchor, changeStatus } from '../desk/tabs.ts'
import { membership } from '../security/identity.ts'
import { scrub } from '../assistant/model.ts'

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
        label: '브라우저 열기',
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
        const label = '인증번호 입력 · ' + url.host.slice(0, 126)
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
                label: '인증번호를 입력했습니다. 브라우저에서 결과를 확인하세요.'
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
      return { sessionId: session.id, title, challengeId: session.challengeId }
    } catch (error) {
      if (session) await close(session)
      else if (isolated) await isolated.close().catch(() => {})
      throw error
    } finally {
      starting.delete(anchorId)
    }
  })
}
