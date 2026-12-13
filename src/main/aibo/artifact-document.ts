import { PLUGIN_FRAME_TRANSPORT_GLOBAL } from '../../shared/plugins/frames/plugin-frame-guest'

// A fixed bootstrap is the only document served. App code arrives on this guest's private preload transport.
const bootstrap = `
(() => {
  const transport = window['${PLUGIN_FRAME_TRANSPORT_GLOBAL}']
  delete window['${PLUGIN_FRAME_TRANSPORT_GLOBAL}']
  if (!transport) return
  const send = transport.send
  let data, saved, active = false
  const parse = JSON.parse
  const stringify = JSON.stringify
  const receive = (message) => {
    if (message.type === 'ping') {
      send({type:'pong', nonce:message.nonce})
      return
    }
    if (message.type === 'context' && active) {
      data = message.data
      window.dispatchEvent(new Event('aibochange'))
      return
    }
    if (message.type === 'theme' && active) {
      const theme = document.getElementById('aibo-tokens')
      if (theme) theme.textContent = message.theme
      return
    }
    if (message.type !== 'start' || active) return
    active = true
    data = message.data
    saved = message.saved
    document.open()
    Object.defineProperty(window, 'aibo', { value:Object.freeze({
      list(kind) {
        return Array.isArray(data[kind]) ? data[kind].map(({id,title}) => ({id,title})) : []
      },
      open(kind,id) {
        if (typeof kind === 'string' && typeof id === 'string') send({type:'open', kind, id})
      },
      load() { return saved === null ? null : parse(saved) },
      save(value) {
        const json = stringify(value)
        if (typeof json !== 'string' || new TextEncoder().encode(json).length > 32768) {
          throw new Error('최대 32 KiB의 JSON만 저장할 수 있습니다.')
        }
        send({type:'save', json})
        saved = json
      }
    }) })
    const report = (reason) => send({type:'error', message:String(reason).slice(0,240)})
    window.addEventListener('error', e => report(e.message))
    window.addEventListener('unhandledrejection', e => report(e.reason))
    window.addEventListener('securitypolicyviolation', e => send({type:'blocked', name:e.effectiveDirective}))
    document.write('<!doctype html><html><head><meta charset="utf-8"><style id="aibo-tokens">'+message.theme+'</style>'+message.html)
    document.close()
    send({type:'ready'})
  }
  transport.subscribe(receive)
})()
`

export function artifactDocument(): Response {
  return new Response(`<!doctype html><meta charset="utf-8"><script>${bootstrap}</script>`, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy': [
        'sandbox allow-scripts',
        "default-src 'none'",
        "script-src 'unsafe-inline'",
        "style-src 'unsafe-inline'",
        'img-src data: blob:',
        'media-src data: blob:',
        'font-src data:',
        "connect-src 'none'",
        "frame-src 'none'",
        "worker-src 'none'",
        "base-uri 'none'",
        "form-action 'none'"
      ].join('; '),
      'permissions-policy':
        'camera=(), microphone=(), display-capture=(), geolocation=(), clipboard-read=(), clipboard-write=(), fullscreen=(), payment=(), usb=()'
    }
  })
}
