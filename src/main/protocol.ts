import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Session } from 'electron'
import type { Assets } from './assets'

export const home = 'aibo://app/index.html'
export const rendererPath = path.join(__dirname, '../renderer')
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.json': 'application/json',
  '.moc3': 'application/octet-stream',
  '.vrm': 'model/gltf-binary',
  '.svg': 'image/svg+xml'
}
const csp = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' blob: data:",
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'"
].join('; ')
export function serve(session: Session, assets: Assets) {
  session.protocol.handle('aibo', async (request) => {
    const deny = () => new Response('Unavailable', { status: 404 })
    try {
      const url = new URL(request.url),
        file = url.pathname
      if (
        url.host !== 'app' ||
        url.username ||
        url.password ||
        request.method !== 'GET' ||
        !mime[path.extname(file)]
      )
        return deny()
      const local =
        /^\/(?:index\.html|app\.(?:css|js)|capture\.worklet\.js|aibo\.png|(?:chunks|media)\/[\w.()[\]-]+)$/.test(
          file
        )
      const bytes = local ? await readFile(path.join(rendererPath, file)) : assets.resolve(file)
      if (!bytes) return deny()
      return new Response(new Uint8Array(bytes), {
        headers: {
          'Content-Type': mime[path.extname(file)],
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': csp,
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Cache-Control': local ? 'private, max-age=0' : 'no-store'
        }
      })
    } catch {
      return deny()
    }
  })
}
