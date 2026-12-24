import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readdir, readFile } from 'node:fs/promises'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { language, languages, trIn, type Language } from '@aibo/words'
import type { Module } from './contract.ts'
import { viaPhone } from './desktop/door.ts'

const types: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8',
  zip: 'application/zip',
  png: 'image/png',
  webp: 'image/webp',
  woff2: 'font/woff2',
  ico: 'image/x-icon'
}
const htmlPolicy = [
  "default-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "frame-src 'self' https: http:",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "form-action 'self'"
].join('; ')

type Ready = { data: Buffer; etag: string; compressed?: { gzip: Buffer; br: Buffer } }
function ready(data: Buffer, ext: string): Ready {
  const hash = createHash('sha256').update(data).digest('base64url')
  return {
    data,
    etag: 'W/"' + hash + '"',
    compressed:
      data.length > 4096 && ['css', 'js', 'html', 'svg'].includes(ext)
        ? {
            gzip: gzipSync(data),
            br: brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
          }
        : undefined
  }
}
/** A page says its language itself, before any of its scripts has been read. */
function inLanguage(text: string, which: Language) {
  const name = trIn(which, 'Aibo')
  return text
    .replace('<html lang="en"', `<html lang="${which === 'zh' ? 'zh-CN' : which}"`)
    .replace('"lang": "en"', `"lang": "${which === 'zh' ? 'zh-CN' : which}"`)
    .replaceAll('<title>Aibo</title>', `<title>${name}</title>`)
    .replaceAll('content="Aibo"', `content="${name}"`)
    .replaceAll('name": "Aibo"', `name": "${name}"`)
}

// Only routes discovered in trusted, built distributions are registered. Never resolve
// a caller-supplied filesystem path or serve private workspace data under the static root.
export function serveShell(root?: string): Module {
  return async ({ app }) => {
    const base = root ?? fileURLToPath(new URL('../../', import.meta.url))
    for (const platform of ['desktop', 'mobile']) {
      const folder = join(base, platform, 'dist')
      const prefix = platform === 'desktop' ? '/' : '/mobile/'
      const entries = await readdir(folder, { withFileTypes: true }).catch((err) => {
        if (err?.code === 'ENOENT') return []
        throw err
      })
      if (!entries.some((d) => d.isFile() && d.name === 'index.html')) continue
      if (platform === 'mobile') app.get('/mobile', async (_req, reply) => reply.redirect('/mobile/'))
      const files = entries.filter((f) => f.isFile()).map((f) => f.name)
      if (entries.some((d) => d.isDirectory() && d.name === 'assets')) {
        const assets = await readdir(join(folder, 'assets'), { withFileTypes: true })
        files.push(...assets.filter((f) => f.isFile()).map((f) => 'assets/' + f.name))
      }
      for (const name of files) {
        if (!/^(?:assets\/)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(name)) continue
        const ext = name.split('.').at(-1)!
        const mime = types[ext]
        if (!mime || (ext === 'zip' && name !== 'aibo-source.zip')) continue
        const data = await readFile(join(folder, name))
        const one = ready(data, ext)
        const spoken =
          ext === 'html' || ext === 'webmanifest'
            ? new Map(
                (Object.keys(languages) as Language[]).map((which) => [
                  which,
                  ready(Buffer.from(inLanguage(data.toString(), which)), ext)
                ])
              )
            : undefined
        const url = prefix + (name === 'index.html' ? '' : name)
        app.get(url, async (req, reply) => {
          // A phone gets the phone app, whatever address someone typed.
          if (url === '/' && viaPhone(req.raw)) return reply.redirect('/mobile/')
          const { data, etag, compressed } = spoken?.get(language()) ?? one
          reply
            .header(
              'Cache-Control',
              name.startsWith('assets/') ? 'public,max-age=31536000,immutable' : 'no-cache'
            )
            .header('ETag', etag)
            .header('X-Content-Type-Options', 'nosniff')
            .header('Referrer-Policy', 'no-referrer')
            .header('Cross-Origin-Resource-Policy', 'same-origin')
          // Views that Aibo made have no origin of their own, and write with the same letters. Safari
          // asks for both.
          if (ext === 'woff2')
            reply
              .header('Access-Control-Allow-Origin', '*')
              .header('Cross-Origin-Resource-Policy', 'cross-origin')
          if (ext === 'zip')
            reply.header('Content-Disposition', 'attachment; filename="aibo-source.zip"')
          if (ext === 'html')
            reply
              .header('Content-Security-Policy', htmlPolicy)
              .header('Permissions-Policy', 'camera=(),geolocation=(),microphone=(self)')
          if (compressed) reply.header('Vary', 'Accept-Encoding')
          if (req.headers['if-none-match'] === etag) return reply.code(304).send()
          reply.type(mime)
          if (compressed) {
            const accepted = (req.headers['accept-encoding'] ?? '')
              .split(',')
              .map((v) => v.trim())
              .filter((v) => !/;\s*q=0(?:\.0*)?$/.test(v))
              .map((v) => v.split(';')[0])
            const encoding = accepted.includes('br') ? 'br' : accepted.includes('gzip') ? 'gzip' : null
            if (encoding) return reply.header('Content-Encoding', encoding).send(compressed[encoding])
          }
          return reply.send(data)
        })
        if (name === 'index.html')
          app.get(prefix + 'index.html', async (_req, reply) => reply.redirect(prefix))
      }
    }
  }
}
export const installShell = serveShell()
