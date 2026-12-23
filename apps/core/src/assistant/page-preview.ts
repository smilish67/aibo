import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { BlockList, isIP } from 'node:net'
import { join } from 'node:path'
import { z } from 'zod'
import { Id } from '@aibo/protocol'
import { fail, type Context } from '../contract.ts'

export type Preview = {
  title?: string
  image?: string
  /** Data or a download, not a page to look at. */ skip?: true
}
const inside = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3]
] as const)
  inside.addSubnet(net, bits)
for (const [net, bits] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8]
] as const)
  inside.addSubnet(net, bits, 'ipv6')

// An IPv4-mapped rule in the list would also match every plain IPv4 address, so
// the mapped form is unwrapped instead.
export function internal(address: string, family = isIP(address)) {
  const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([\da-f]{1,4}):([\da-f]{1,4}))$/i.exec(address)
  if (mapped) {
    const [high, low] = [parseInt(mapped[2], 16), parseInt(mapped[3], 16)]
    address = mapped[1] ?? [high >> 8, high & 255, low >> 8, low & 255].join('.')
    family = 4
  }
  return !family || inside.check(address, family === 6 ? 'ipv6' : 'ipv4')
}

// A preview is decoration. It must never become a way to reach this network.
async function open(raw: string, accept: string, signal: AbortSignal) {
  let url = new URL(raw)
  for (let hop = 0; hop < 4; hop++) {
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const found = isIP(host)
      ? [{ address: host, family: isIP(host) }]
      : await lookup(host, { all: true })
    if (!found.length || found.some((a) => internal(a.address, a.family))) return
    const res = await fetch(url, {
      redirect: 'manual',
      signal,
      headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; link-preview)' }
    })
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (!next) return res.ok ? { res, url } : undefined
    await res.body?.cancel()
    url = new URL(next, url)
  }
}
async function read(res: Response, limit: number, whole: boolean) {
  const chunks: Uint8Array[] = []
  let size = 0
  if (!res.body) return
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length
    if (size > limit) {
      if (whole) return
      break
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·'
}
const decode = (s: string) =>
  s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : 0
    return name
      ? (entities[name.toLowerCase()] ?? all)
      : code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : ''
  })
function meta(html: string, name: string) {
  for (const [tag] of html.matchAll(/<meta\s[^>]*>/gi)) {
    if (!new RegExp(`(?:property|name)\\s*=\\s*["']?${name}["'\\s>]`, 'i').test(tag)) continue
    const value = /content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    if (value) return decode(value[1] ?? value[2]).trim()
  }
}
const types: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
}
function kind(b: Buffer) {
  if (b.subarray(0, 4).toString('hex') === '89504e47') return 'png'
  if (b.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg'
  if (b.subarray(0, 4).toString() === 'GIF8') return 'gif'
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'webp'
}

export async function preview(ctx: Context, address: string, moved = false): Promise<Preview> {
  const signal = AbortSignal.timeout(12_000)
  try {
    const page = await open(address, 'text/html', signal)
    if (!page) return {}
    if (!/html/.test(page.res.headers.get('content-type') ?? '')) {
      await page.res.body?.cancel()
      return { skip: true }
    }
    const bytes = await read(page.res, 400_000, false)
    const charset = /charset=["']?([\w-]+)/i.exec(
      (page.res.headers.get('content-type') ?? '') + (bytes?.subarray(0, 2000).toString('latin1') ?? '')
    )?.[1]
    let html = ''
    try {
      html = new TextDecoder(charset ?? 'utf-8').decode(bytes)
    } catch {
      html = bytes?.toString('utf8') ?? ''
    }
    const refresh = /<meta\s[^>]*http-equiv\s*=\s*["']?refresh[^>]*url=([^"'\s>]+)/i.exec(html)?.[1]
    if (refresh && !moved && URL.canParse(decode(refresh), page.url))
      return await preview(ctx, new URL(decode(refresh), page.url).href, true)
    const title = (meta(html, 'og:title') || decode(/<title[^>]*>([^<]*)/i.exec(html)?.[1] ?? ''))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160)
    const icon = [...html.matchAll(/<link\s[^>]*>/gi)]
      .map(([tag]) => tag)
      .filter((tag) => /rel\s*=\s*["']?(?:apple-touch-icon|(?:shortcut )?icon)\b/i.test(tag))
      .sort((a, b) => Number(/apple-touch/i.test(b)) - Number(/apple-touch/i.test(a)))
      .map((tag) => decode(/href\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1] ?? ''))[0]
    let image: string | undefined
    for (const source of [meta(html, 'og:image'), meta(html, 'twitter:image'), icon]) {
      if (image || !source || !URL.canParse(source, page.url)) continue
      const picture = await open(new URL(source, page.url).href, 'image/*', signal).catch(
        () => undefined
      )
      const data = picture && (await read(picture.res, 3_000_000, true))
      const ext = data && kind(data)
      if (data && ext) {
        const name = createHash('sha256').update(data).digest('hex') + '.' + ext
        const dir = join(ctx.dataRoot, 'previews')
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await writeFile(join(dir, name), data, { mode: 0o600 })
        image = name
      }
    }
    return { ...(title ? { title } : {}), ...(image ? { image } : {}) }
  } catch {
    return {}
  }
}
export function installPreviews(ctx: Context) {
  ctx.app.get('/api/workspaces/:workspaceId/previews/:name', async (req, reply) => {
    const { workspaceId, name } = z
      .object({ workspaceId: Id, name: z.string().regex(/^[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/) })
      .parse(req.params)
    await ctx.security.actor(req, workspaceId)
    const data = await readFile(join(ctx.dataRoot, 'previews', name)).catch(() => fail(404, 'not_found'))
    return reply
      .header('cache-control', 'private, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .type(types[name.split('.')[1]])
      .send(data)
  })
}

// The search of the agent hands out passing addresses that stop working after
// a while. A source has to be there tomorrow, so the page itself is noted down.
const passing = /https:\/\/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\/[\w=-]+/g
const settled = new Map<string, Promise<string>>()
async function destination(address: string) {
  const res = await fetch(address, {
    method: 'HEAD',
    redirect: 'manual',
    signal: AbortSignal.timeout(8000)
  })
  const next = res.headers.get('location')
  return next && /^https?:/i.test(next) && URL.canParse(next) ? new URL(next).href : address
}
export async function lasting(text: string) {
  const found = [...new Set(text.match(passing) ?? [])]
  const pages = await Promise.all(
    found.map((address) => {
      const known = settled.get(address)
      if (known) return known
      const looked = destination(address).catch(() => {
        settled.delete(address)
        return address
      })
      settled.set(address, looked)
      if (settled.size > 2000) settled.delete(settled.keys().next().value!)
      return looked
    })
  )
  const names = new Map(found.map((address, i) => [address, pages[i].replace(/\)/g, '%29')]))
  return text.replace(passing, (address) => names.get(address) ?? address)
}
