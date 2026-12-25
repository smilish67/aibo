import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { locale, tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { localDay } from '../apps/clock.ts'
import { stateName, states } from '../work/catalog.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { embedded } from '../desktop/host.ts'
import { lifeOf } from '../life.ts'
import { access, lockProject, projectKeys, projectRoot } from './access.ts'
import {
  announceCard,
  cardData,
  covers,
  grow,
  insertCard,
  occupied,
  vacant,
  visibleCard,
  type Bounds
} from './board.ts'
import { alone, plain } from './alone.ts'
import { helpers, parts } from './kit.ts'
import { unread } from './unread.ts'
import { currentWindow } from './windows.ts'

// A view is a small page Aibo writes on request and puts on the canvas. It
// runs in a frame of its own without an origin, a network or the app around
// it. Project data comes in through a few questions the app answers.
export const policy = [
  // Forms may be used but go nowhere: without this their fields and buttons would be dead.
  'sandbox allow-scripts allow-forms',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  "font-src 'self' data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
  // Every text that turns into markup or a script passes the bridge first.
  "require-trusted-types-for 'script'",
  'trusted-types default'
].join('; ')
/** What a view is served with. The allowed connections cover what no policy does, see alone.ts. */
export const served = {
  'Content-Security-Policy': policy,
  'Connection-Allowlist': '(response-origin)',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'Referrer-Policy': 'no-referrer'
}
export const largest = 400_000

// The roles of packages/client/src/look.css, by the names that views use, also by one that no skill
// names and models use all the same, `--bg`. Many a page names the font of some system for its body out
// of habit, so there the letters of the app have the last word.
const style = `
@font-face{font-family:'Pretendard Variable';src:url(/PretendardVariable.woff2) format('woff2');font-weight:45 920}
@font-face{font-family:'Pretendard Latin';src:url(/PretendardVariable.woff2) format('woff2');font-weight:45 920;unicode-range:U+0-2017,U+2020-2025,U+2027-2E7F,U+3130-318F,U+AC00-D7AF}
:root{color-scheme:dark;--bg:#17171d;--text:#f2f2f5;--soft:#c3c3ca;--faint:#9c9ca5;--panel:#212128;--line:#ffffff17;
--blue:#8fb2f2;--green:#68d7a1;--yellow:#f1c961;--red:#fd7273;--pink:#e79dc2;--teal:#6fcfc6;--purple:#b7a3ee;
--words:-apple-system,'Pretendard Variable',Pretendard,'Apple SD Gothic Neo','Malgun Gothic',system-ui,sans-serif;--wrap:normal}
:root:lang(ko){--wrap:keep-all}
:root:lang(ja){--words:-apple-system,'Pretendard Latin','Hiragino Sans','Yu Gothic UI',system-ui,sans-serif}
:root:lang(zh){--words:-apple-system,'Pretendard Latin','PingFang SC','Microsoft YaHei UI',system-ui,sans-serif}
*{box-sizing:border-box}
html{padding:4px 16px 16px;background:transparent;overflow:auto;scrollbar-width:thin;scrollbar-color:#ffffff2e transparent}
body{margin:0;background:transparent;color:var(--text);
font:14px/1.55 var(--words);letter-spacing:-.01em;word-break:var(--wrap);overflow-wrap:break-word}
:root:root:root body{font-family:var(--words)}
h1,h2,h3{margin:0 0 8px;font-weight:650;line-height:1.35}h1{font-size:18px}h2{font-size:15px}h3{font-size:14px}
p{margin:0 0 8px}small{color:var(--soft)}a{color:#8ec5ec}
button,select,input{font:inherit;color:inherit;border:1px solid var(--line);border-radius:9px;background:#ffffff0d;padding:5px 11px}
select option{background:#212128}
button{cursor:pointer}button:hover{background:#ffffff1f}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px 10px 6px 0;border-bottom:1px solid var(--line);vertical-align:top}
:focus-visible{outline:2px solid #f2f2f5;outline-offset:2px}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`
/** What the ready parts say by themselves. */
const words = () => ({
  move: tr(
    'Can be moved: pick it up with the space bar, choose a place with the arrow keys, put it down with the space bar'
  ),
  removed: tr('Removed.'),
  undo: tr('Undo'),
  undated: tr('No due date'),
  unsaved: tr('Not saved yet. Trying again.'),
  full: tr('This holds more than can be kept. Remove something to save it.'),
  unkept: tr("What you enter here can't be kept at the moment.")
})

// This runs before anything Aibo wrote. It keeps the only line to the app to
// itself and says with every message whether the person has just pressed
// something in here, so what a page does alone is never taken for a wish. The
// prototypes it depends on are frozen, or the page could take the line over.
// Letting go of something that was carried is the person's wish as well, however long it took.
// The key shows that a line comes from here and not from the page. It works once
// and is gone from the document before the page can read it.
// That a page grows while it is being measured is no mistake, though browsers report it as one.
// The ready parts are there by their names too, where a page may put something of its own.
// It is ready when its questions are answered and nothing moved for a moment, at
// the latest after five seconds. Then it looks whether all writing can be read.
const bridge = (key: string, ready: boolean) => `(()=>{
document.currentScript.remove()
${alone}const {port1:line,port2}=new MessageChannel(),press=navigator.userActivation,clock=performance.now.bind(performance)
let released=-9999
for(const name of ['pointerup','drop'])addEventListener(name,e=>{if(e.isTrusted)released=clock()},true)
for(const o of [press,UserActivation.prototype,MessagePort.prototype,MessageEvent.prototype,Event.prototype,EventTarget.prototype])Object.freeze(o)
parent.postMessage({aibo:'line',key:'${key}'},'*',[port2])
const waiting=new Map(),heard=[];let n=0,height=0
const post=m=>line.postMessage({...m,pressed:press.isActive||clock()-released<1000})
const call=(type,value)=>new Promise((yes,no)=>{const id=++n;waiting.set(id,[yes,no]);post({id,type,value})})
line.onmessage=e=>{const m=e.data
if(m.type==='changed'){for(const f of heard)try{f()}catch(x){report(x)}return}
const w=waiting.get(m.id);if(!w)return;waiting.delete(m.id);m.error?w[1](Error(m.error)):w[0](m.value)}
const report=x=>post({type:'problem',value:String(x&&x.stack||x&&x.message||x).slice(0,1500)})
addEventListener('error',e=>{if(!/^ResizeObserver loop/.test(e.message))report(e.error||e.message)});addEventListener('unhandledrejection',e=>report(e.reason))
const asks={data:k=>call('data',k),load:()=>call('load'),save:v=>call('save',v),
open:t=>call('open',t),ask:t=>call('ask',String(t)),change:(id,v)=>call('change',{id,...v}),onchange:f=>{heard.push(f)}}
const kit=(${helpers})(asks,${JSON.stringify(words())},()=>post({type:'keeps'}))
window.aibo=Object.freeze({...asks,...kit})
${ready ? 'for(const name in kit)Object.defineProperty(window,name,{value:kit[name],writable:true,configurable:true})' : ''}
const measure=()=>{const h=Math.ceil(document.documentElement.getBoundingClientRect().height);if(h&&Math.abs(h-height)>1)post({type:'size',value:height=h})}
const unread=${unread}
addEventListener('load',()=>{new ResizeObserver(measure).observe(document.documentElement);measure()
let quiet=0,before='',left=50
const wait=setInterval(()=>{const now=[waiting.size,height,document.fonts.status,document.body.querySelectorAll('*').length,document.body.textContent.length].join()
quiet=waiting.size||document.fonts.status!=='loaded'||now!==before?0:quiet+1;before=now
if(quiet<3&&--left)return
clearInterval(wait);measure();let flaws=[];try{flaws=unread()}catch{}
post({type:'ready',value:flaws})},100)})
addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('a[href]');if(!a)return;e.preventDefault();if(/^https?:/.test(a.href))window.aibo.open({url:a.href})})
addEventListener('wheel',e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();post({type:'zoom',value:{by:e.deltaY,x:e.clientX,y:e.clientY}})},{passive:false})
})()`

// Only a page that was written with the ready parts gets their look. One from before has classes of
// its own by the same names, and it should stay as it was.
const mark = '<!-- parts -->'
export const withParts = (html: string) => (html.startsWith(mark) ? html : mark + '\n' + html)
export const hasParts = (html: string) => html.startsWith(mark)
/** The whole page around what Aibo wrote. */
export const pageOf = (html: string, key: string) =>
  `<!doctype html><html lang="${locale()}"><head><meta charset="utf-8"><style>${style}${hasParts(html) ? parts : ''}</style><script>${bridge(key, hasParts(html))}</script></head><body>${plain(html)}</body></html>`

const keysOut = new Map<string, string>()
function newKey(id: string) {
  const key = randomBytes(24).toString('base64url')
  keysOut.set(key, id)
  if (keysOut.size > 500) keysOut.delete(keysOut.keys().next().value!)
  return key
}

const folder = (ctx: Context, id: string) => join(ctx.dataRoot, 'views', id)
async function put(path: string, data: string) {
  const tmp = path + '.' + randomUUID()
  await writeFile(tmp, data, { mode: 0o600 })
  await rename(tmp, path)
}
// The same view may be open on the phone, or beside itself in a larger window. It hears that something
// was entered as soon as the person rests for a moment.
const entering = new Map<string, ReturnType<typeof setTimeout>>()
function entered(ctx: Context, { workspaceId }: Actor, projectId: string, id: string) {
  clearTimeout(entering.get(id))
  const tell = () => {
    entering.delete(id)
    if (!lifeOf(ctx)?.aborted)
      void ctx.security.publish({ workspaceId }, { type: 'board:changed', projectId, blockId: id })
  }
  entering.set(id, setTimeout(tell, 400).unref())
}
type Seen = { problem?: string; height?: number; unread?: string[] }
const watching = new Map<string, (seen: Seen) => void>()
/** What the person's window says about a version it has just drawn. */
function drawn(id: string, version: number, ms: number, signal?: AbortSignal) {
  const key = id + '/' + version
  return new Promise<Seen | undefined>((resolve) => {
    const end = (seen?: Seen) => {
      clearTimeout(timer)
      watching.delete(key)
      resolve(seen)
    }
    const timer = setTimeout(end, ms)
    signal?.addEventListener('abort', () => end(), { once: true })
    watching.set(key, end)
  })
}

/** What a view keeps, and a mark of it that says whether it is still what somebody has read. */
async function kept(ctx: Context, id: string) {
  const text = await readFile(join(folder(ctx, id), 'state.json'), 'utf8').catch(() => 'null')
  return { text, version: createHash('sha256').update(text).digest('base64url') }
}
// Comparing and writing must not be parted by another save of the same view.
const turns = new Map<string, Promise<unknown>>()
function inTurn<T>(id: string, work: () => Promise<T>) {
  const next = (turns.get(id) ?? Promise.resolve()).then(work, work)
  turns.set(id, next)
  const done = () => turns.get(id) === next && turns.delete(id)
  next.then(done, done)
  return next
}

type Card = Bounds & { payload: string; title: string }
async function find(ctx: Context, actor: Actor, project: string, id: string) {
  const row = await ctx.db.one<Card>(
    sql`SELECT b.payload_json AS payload,b.x,b.y,b.width,b.height FROM board_cards b WHERE b.id=${id}
      AND b.project_id=${project} AND b.removed_at IS NULL AND ${visibleCard(actor)}`
  )
  const payload = row && JSON.parse(row.payload)
  return payload?.artifactType === 'view'
    ? { ...row!, view: payload.view as number, payload }
    : undefined
}
export async function viewsOf(ctx: Context, actor: Actor, project: string) {
  const rows = await ctx.db.rows<{ id: string; payload: string }>(
    sql`SELECT b.id,b.payload_json AS payload FROM board_cards b WHERE b.project_id=${project}
      AND b.removed_at IS NULL AND b.card_type='artifact' AND ${visibleCard(actor)} ORDER BY b.updated_at DESC`
  )
  return rows
    .map((r) => ({ id: r.id, ...(JSON.parse(r.payload) as { title: string; artifactType: string }) }))
    .filter((r) => r.artifactType === 'view')
    .map(({ id, title }) => ({ id, title }))
}
export async function readView(ctx: Context, actor: Actor, project: string, id: string) {
  const card = await find(ctx, actor, project, id)
  if (!card) return
  const html = await readFile(join(folder(ctx, id), card.view + '.html'), 'utf8')
  const { text } = await kept(ctx, id)
  return {
    title: String(card.payload.title),
    width: card.width,
    version: card.view,
    html,
    entered: text
  }
}
/** What the person chose or entered in these views since it was `known`, the last three of them. What
 * they do there is said to Aibo as much as what they type beside it. */
export async function enteredIn(ctx: Context, ids: string[], known: Map<string, number>) {
  const touched = await Promise.all(
    ids.map(async (id) => {
      const at = await stat(join(folder(ctx, id), 'state.json')).catch(() => undefined)
      return { id, at: at?.mtimeMs ?? 0 }
    })
  )
  const fresh = touched.filter(({ id, at }) => at && known.get(id) !== at)
  for (const { id, at } of fresh) known.set(id, at)
  const last = fresh.sort((a, b) => b.at - a.at).slice(0, 3)
  return new Map(
    await Promise.all(last.map(async ({ id }) => [id, (await kept(ctx, id)).text] as const))
  )
}
/** The room of a view that asks for no other. Glass keeps as much free for it, so that a screen that
 * went there has all of it in front when it is ready. */
export const viewSize = { width: 760, height: 360 }
export async function saveView(
  ctx: Context,
  actor: Actor,
  project: string,
  id: string,
  input: { title: string; html: string; width?: number },
  signal?: AbortSignal
): Promise<{ version: number; seen?: Seen }> {
  if (Buffer.byteLength(input.html) > largest) fail(413, 'view_too_large')
  await mkdir(folder(ctx, id), { recursive: true, mode: 0o700 })
  const existing = await find(ctx, actor, project, id)
  const kept = (await readdir(folder(ctx, id))).flatMap((f) => /^(\d+)\.html$/.exec(f)?.[1] ?? [])
  const version = Math.max(0, ...kept.map(Number)) + 1
  await put(join(folder(ctx, id), version + '.html'), input.html)
  const payload = { artifactType: 'view', title: input.title, summary: input.title, view: version }
  // Nobody waits for it when the work is called off already.
  const seen = drawn(id, version, signal?.aborted ? 0 : 9000, signal)
  if (existing) {
    await ctx.db.transaction(async (tx) => {
      await lockProject(tx, project)
      const { x, y } = existing
      let at: Bounds = { x, y, width: existing.width ?? null, height: existing.height ?? null }
      if (input.width && input.width > (at.width ?? 640))
        at = grow(await around(tx, actor, project, at), at, input.width, at.height ?? 360)
      else if (input.width) at.width = input.width
      await tx.rows(sql`UPDATE board_cards SET payload_json=${JSON.stringify(payload)},x=${at.x},y=${at.y},
        width=${at.width},revision=revision+1,updated_at=${new Date().toISOString()}
        WHERE id=${id} AND project_id=${project}`)
    })
    await ctx.security.publish(
      { workspaceId: actor.workspaceId },
      { type: 'board:changed', projectId: project, blockId: id }
    )
  } else {
    const card = await ctx.db.transaction(async (tx) => {
      await lockProject(tx, project)
      return insertCard(tx, actor, project, {
        id,
        cardType: 'artifact',
        payload,
        width: input.width ?? viewSize.width,
        height: viewSize.height
      })
    })
    await announceCard(ctx, actor, card)
  }
  return { version, seen: await seen }
}

/** What else lies on the canvas. */
const around = async (tx: Query, actor: Actor, project: string, at: Bounds) =>
  (await occupied(tx, actor, project)).filter((r) => r.x !== at.x || r.y !== at.y)

/** Every card as Aibo needs it to think about the canvas as a whole. */
export async function layoutOf(ctx: Context, actor: Actor, project: string) {
  const rows = await ctx.db.rows<Bounds & { id: string; type: string; payload: string }>(
    sql`SELECT b.id,b.card_type AS type,b.payload_json AS payload,b.x,b.y,b.width,b.height FROM board_cards b
      LEFT JOIN project_documents d ON b.id=d.card_id WHERE b.project_id=${project} AND b.removed_at IS NULL
      AND d.archived_at IS NULL AND ${visibleCard(actor)} ORDER BY b.created_at,b.id LIMIT 200`
  )
  return rows.map((r) => {
    const stored = cardData(r.type, r.payload)
    const window = r.type === 'live_ref' && stored.refType === 'window'
    const data = window ? currentWindow(ctx, actor, stored) : stored
    return {
      id: r.id,
      kind: window
        ? data.window
        : data.documentId
          ? 'document'
          : data.artifactType === 'view'
            ? 'view'
            : /^image\//.test(String(data.mimeType))
              ? 'picture'
              : data.mimeType === 'application/pdf'
                ? 'pdf'
                : r.type,
      title: String(data.title ?? data.refId ?? ''),
      about: window
        ? String((data.window === 'session' ? data.status : (data.url ?? data.path)) ?? '')
        : String(data.summary ?? data.text ?? '').slice(0, 160),
      ...(data.window === 'session' ? { session: String(data.refId) } : {}),
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width ?? 300),
      height: Math.round(r.height ?? 176)
    }
  })
}

export const kinds = ['project', 'issues', 'documents', 'cards'] as const
/** What a view can ask about its project, in words its writer can rely on. */
async function dataOf(ctx: Context, actor: Actor, project: string, kind: (typeof kinds)[number]) {
  // Other views are pages of their own and no business of this one.
  if (kind === 'cards') return (await layoutOf(ctx, actor, project)).filter((one) => one.kind !== 'view')
  if (kind === 'documents')
    return ctx.db.rows(
      sql`SELECT d.card_id AS id,d.title,substr(d.plain_text,1,4000) AS text,d.updated_at AS updated
        FROM project_documents d JOIN board_cards b ON b.id=d.card_id WHERE b.project_id=${project}
        AND b.removed_at IS NULL AND d.archived_at IS NULL AND ${visibleCard(actor)}
        ORDER BY d.updated_at DESC LIMIT 100`
    )
  if (kind === 'project') {
    const row = await ctx.db.one<{ name: string; key: string }>(
      sql`SELECT name,key_prefix AS key FROM projects WHERE id=${project}`
    )
    const steps = await ctx.db.transaction((tx) => states(tx, project))
    return {
      ...row,
      today: localDay(new Date()),
      states: steps.map((s) => ({ id: s.id, name: s.name, stage: s.stateGroup }))
    }
  }
  const labels = await ctx.db.rows<{ id: string; name: string }>(
    sql`SELECT l.issue_id AS id,n.name FROM issue_labels l JOIN labels n ON n.id=l.label_id
      WHERE l.project_id=${project} ORDER BY n.name`
  )
  const rows = await ctx.db.rows<{ id: string; state: string }>(
    sql`SELECT i.id,i.issue_key AS key,i.title,substr(i.description_md,1,1000) AS description,
      i.state_id AS "stateId",s.name AS state,s.state_group AS stage,i.priority,i.due_date AS due,
      u.name AS assignee,i.created_at AS created,i.updated_at AS updated FROM active_issues i
      JOIN issue_states s ON s.id=i.state_id LEFT JOIN users u ON u.id=i.assignee_id
      WHERE i.project_id=${project} ORDER BY i.sequence_id LIMIT 1000`
  )
  return rows.map(({ state, ...r }) => ({
    ...r,
    state: stateName(state),
    labels: labels.filter((l) => l.id === r.id).map((l) => l.name)
  }))
}
export type Place = {
  id: string
  x: number
  y: number
  width?: number | null
  height?: number | null
}
export async function arrange(
  ctx: Context,
  actor: Actor,
  project: string,
  places: Place[],
  /** Only cards that still lie where they were put. */
  from?: Map<string, Bounds>
) {
  let moved = 0
  const before = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, project)
    const old: (Bounds & { id: string })[] = []
    for (const place of places) {
      const now = await tx.one<Bounds & { id: string }>(
        sql`SELECT b.id,b.x,b.y,b.width,b.height FROM board_cards b WHERE b.id=${place.id}
          AND b.project_id=${project} AND b.removed_at IS NULL AND ${visibleCard(actor)}`
      )
      if (!now) continue
      const put = from?.get(place.id)
      if (put && (['x', 'y', 'width', 'height'] as const).some((k) => put[k] !== now[k])) {
        moved++
        continue
      }
      old.push(now)
      const { x, y, width, height } = { ...now, ...place }
      await tx.rows(sql`UPDATE board_cards SET x=${x},y=${y},width=${width},height=${height},
        revision=revision+1,updated_at=${new Date().toISOString()} WHERE id=${place.id} AND project_id=${project}`)
    }
    return old
  })
  if (before.length)
    await ctx.security.publish(
      { workspaceId: actor.workspaceId },
      { type: 'board:changed', projectId: project, blockId: before[0].id }
    )
  if (moved) fail(409, 'edit_conflict')
  return before
}

const keys = projectKeys.extend({ id: Id })
export function installViews(ctx: Context) {
  const { app } = ctx
  const path = projectRoot + '/views/:id'
  // Only the PC app closes the last way out, a frame that opens another page.
  const local = () => embedded() || fail(404, 'not_found')
  app.get(path + '/:version', async (req, reply) => {
    local()
    const { actor, projectId } = await access(ctx, req)
    const { id, version } = keys
      .extend({ version: z.coerce.number().int().positive() })
      .parse(req.params)
    if (!(await find(ctx, actor, projectId, id))) fail(404, 'unknown_card')
    const html = await readFile(join(folder(ctx, id), version + '.html'), 'utf8').catch(() =>
      fail(404, 'not_found')
    )
    return reply
      .headers(served)
      .type('text/html; charset=utf-8')
      .send(pageOf(html, newKey(id)))
  })
  app.post(path + '/line', async (req) => {
    local()
    await access(ctx, req)
    const { id } = keys.parse(req.params)
    const { key } = z.strictObject({ key: z.string().max(64) }).parse(req.body)
    return { ok: keysOut.get(key) === id && keysOut.delete(key) }
  })
  app.get(path + '/data/:kind', async (req) => {
    local()
    const { actor, projectId } = await access(ctx, req)
    const { id, kind } = keys.extend({ kind: z.enum(kinds) }).parse(req.params)
    if (!(await find(ctx, actor, projectId, id))) fail(404, 'unknown_card')
    return { value: await dataOf(ctx, actor, projectId, kind) }
  })
  // What the person did in it: a vote, an order, a filter.
  app.get(path + '/state', async (req) => {
    local()
    const { actor, projectId } = await access(ctx, req)
    const { id } = keys.parse(req.params)
    if (!(await find(ctx, actor, projectId, id))) fail(404, 'unknown_card')
    const { text, version } = await kept(ctx, id)
    return { value: JSON.parse(text), version }
  })
  app.put(path + '/state', async (req) => {
    local()
    const { actor, projectId } = await access(ctx, req, tr('Save the state of a view'))
    const { id } = keys.parse(req.params)
    // Without a version the last one wins.
    const { value, version } = z
      .strictObject({ value: z.json(), version: z.string().max(64).optional() })
      .parse(req.body)
    const data = JSON.stringify(value)
    if (data.length > 200_000) fail(413, 'view_too_large')
    if (!(await find(ctx, actor, projectId, id))) fail(404, 'unknown_card')
    const next = await inTurn(id, async () => {
      if (version && (await kept(ctx, id)).version !== version) fail(409, 'view_changed')
      await put(join(folder(ctx, id), 'state.json'), data)
      return (await kept(ctx, id)).version
    })
    entered(ctx, actor, projectId, id)
    return { ok: true, version: next }
  })
  app.post(path + '/drawn', async (req) => {
    local()
    const { actor, projectId } = await access(ctx, req)
    const { id } = keys.parse(req.params)
    const seen = z
      .strictObject({
        version: z.int().positive(),
        problem: z.string().max(2000).optional(),
        height: z.number().positive().max(20000).optional(),
        unread: z.array(z.string().max(200)).max(8).optional()
      })
      .parse(req.body)
    const card = await find(ctx, actor, projectId, id)
    if (!card || card.view !== seen.version) return { ok: false }
    watching.get(id + '/' + seen.version)?.(seen)
    if (!seen.height || card.payload.fitted === seen.version) return { ok: true }
    // Fit the card to what was drawn, once for each version. Later the size
    // belongs to the person.
    const height = Math.round(Math.min(Math.max(seen.height + 52, 120), 1600))
    await ctx.db.transaction(async (tx) => {
      await lockProject(tx, projectId)
      const { x, y } = card
      const width = card.width ?? 640
      const now = { x, y, width, height: card.height ?? 360 }
      const others = await around(tx, actor, projectId, now)
      let at: Bounds = { ...now, height }
      if (card.view === 1) {
        if (others.some((r) => covers(r, at))) at = { ...vacant(others, at), width, height }
      } else if (height > now.height) at = grow(others, now, width, height)
      await tx.rows(sql`UPDATE board_cards SET x=${at.x},y=${at.y},width=${at.width},height=${at.height},
        payload_json=${JSON.stringify({ ...card.payload, fitted: seen.version })},revision=revision+1
        WHERE id=${id} AND project_id=${projectId}`)
    })
    await ctx.security.publish(
      { workspaceId: actor.workspaceId },
      { type: 'board:changed', projectId, blockId: id }
    )
    return { ok: true }
  })
}
