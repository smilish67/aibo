import { randomUUID } from 'node:crypto'
import { SURFACE_LIMITS, type SurfaceControl, type SurfaceView } from '../../../shared/surfaces'
import {
  walkAXNodes,
  type AXNode,
  type SnapshotEntry
} from '../../browser/cdp/snapshots/snapshot-ax-tree-walk'
import { isPrivate, isRestricted, SurfaceError } from '../safety'
import { searchAddress, webAddress, type WebResponse } from './origin'

export type StaticControl =
  { type: 'link'; href: string } | { type: 'search'; action: string; name: string }

export interface ParsedDocument {
  title: string
  controls: Record<string, StaticControl>
  partial: boolean
}

export interface WebPage {
  view: SurfaceView
  /** Only the main process knows the form's field name. */
  fields: Map<string, string>
}

// This self-contained function runs in a private JS world on our empty CSP shell.
// The imported HTML stays in an inert template. Only text nodes and our own
// inert controls are added to the live document. No styles, URLs, or handlers.
export function renderInertDocument(body: string, plain: boolean): ParsedDocument {
  const template = document.createElement('template')
  const root = template.content
  if (plain) {
    const lines = body.slice(0, 28001).split(/\r?\n/)
    for (const line of lines.slice(0, 701)) {
      const pre = document.createElement('pre')
      pre.textContent = line
      root.append(pre)
    }
  } else {
    template.innerHTML = body
  }
  const out: ParsedDocument = {
    title:
      root.querySelector('title')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 180) ?? '',
    controls: {},
    partial: plain && (body.length > 28000 || root.childNodes.length > 700)
  }
  const hasBase = Boolean(root.querySelector('base[href]'))
  const hidden =
    'title,base,meta,style,script,noscript,template,svg,canvas,object,iframe,embed,audio,video,dialog,details:not([open]),[hidden],[inert],[aria-hidden="true"],[contenteditable],textarea,select,button,input'
  const block =
    'p,div,h1,h2,h3,h4,h5,h6,article,section,aside,header,footer,nav,main,li,ul,ol,table,tr,blockquote,pre,br,hr,dl,dt,dd'
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
  const fragment = document.createDocumentFragment()
  let pending = ''
  let visited = 0
  let amount = 0
  let items = 0
  let controls = 0
  function full() {
    return visited > 16000 || amount > 28000 || items >= 700
  }
  function flush() {
    const text = clean(pending)
    pending = ''
    if (!text) return
    if (amount + text.length > 28000 || items >= 700) out.partial = true
    const p = document.createElement('p')
    p.textContent = text.slice(0, Math.max(0, 28000 - amount))
    amount += text.length
    items++
    fragment.append(p)
  }
  function add(label: string, data: StaticControl) {
    if (!label || label.length > 140 || controls >= 160) {
      out.partial = true
      return
    }
    const id = 'c' + ++controls
    out.controls[id] = data
    const el = document.createElement('button')
    el.setAttribute('data-control', id)
    el.textContent = label
    fragment.append(el)
    items++
  }
  function form(el: Element) {
    const fields = el.querySelectorAll('input,select,textarea,button')
    // Do not replay hidden fields, multi-field or scripted forms.
    const inputs = Array.from(fields).filter(
      (entry) => !entry.matches('button:not([type]),button[type="submit"],input[type="submit"]')
    )
    const input = inputs[0]
    const action = el.getAttribute('action') ?? ''
    if (
      (el.getAttribute('method') ?? 'get').toLowerCase() !== 'get' ||
      el.querySelector(
        '[formaction],[formmethod],[formtarget],[form],[name][type=submit],button[name]'
      ) ||
      inputs.length !== 1 ||
      !input.matches('input[type="search"],input[type="text"],input:not([type])') ||
      input.matches(
        '[disabled],[readonly],[value]:not([value=""]),[hidden],[aria-hidden="true"]'
      ) ||
      (hasBase && !/^https:\/\//i.test(action))
    ) {
      out.partial = true
      return
    }
    const label = clean(
      input.getAttribute('aria-label') || input.getAttribute('placeholder') || '사이트 검색'
    )
    add(label, { type: 'search', action, name: input.getAttribute('name') ?? '' })
  }
  function visit(node: Node, depth: number): void {
    if (full() || depth > 70) {
      out.partial = true
      return
    }
    visited++
    if (node.nodeType === Node.TEXT_NODE) {
      pending += (node.nodeValue ?? '').slice(0, 28_001)
      if (pending.length > 28_000) flush()
      return
    }
    if (
      !(node instanceof Element) ||
      node.matches(hidden) ||
      node.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(node.getAttribute('style') ?? '')
    )
      return
    if (node.matches('form')) {
      flush()
      form(node)
      return
    }
    if (node.matches('a[href]')) {
      // Keep linked words inside a sentence so citations do not silently drop them.
      if (node.closest('p,blockquote,td,th,dt,dd,h1,h2,h3,h4,h5,h6')) {
        for (const child of node.childNodes) visit(child, depth + 1)
      } else flush()
      const href = node.getAttribute('href') ?? ''
      const label = clean(
        node.getAttribute('aria-label') ||
          (!node.querySelector(hidden) && node.textContent) ||
          node.querySelector('img')?.alt ||
          ''
      )
      if (
        !node.hasAttribute('download') &&
        !node.hasAttribute('ping') &&
        href &&
        !href.startsWith('#') &&
        (!hasBase || /^https:\/\//i.test(href))
      ) {
        add(label, { type: 'link', href })
      }
      return
    }
    const isBlock = node.matches(block)
    if (isBlock) flush()
    if (node.matches('td,th')) pending += ' '
    for (const child of node.childNodes) {
      visit(child, depth + 1)
      if (full()) {
        out.partial = true
        break
      }
    }
    if (isBlock) flush()
  }
  for (const child of root.childNodes) {
    visit(child, 0)
    if (full()) {
      out.partial = true
      break
    }
  }
  flush()
  document.body.replaceChildren(fragment)
  return out
}

export function buildWebPage(
  source: string,
  parsed: ParsedDocument,
  nodes: AXNode[],
  controlIds: ReadonlyMap<number, string>
): WebPage {
  const entries: SnapshotEntry[] = []
  let count = 0
  walkAXNodes(nodes, 0, entries, () => ++count)
  const fields = new Map<string, string>()
  const controls: SurfaceControl[] = []
  const text: string[] = []
  let remaining: number = SURFACE_LIMITS.webText
  let partial = parsed.partial
  for (const entry of entries) {
    const label = entry.name.trim()
    if (!label || isPrivate(label)) {
      partial = true
      continue
    }
    if (!entry.ref && entry.role === 'text') {
      if (remaining > 1) {
        const line = label.slice(0, remaining - 1).replace(/[\ud800-\udbff]$/, '')
        text.push(line)
        remaining -= line.length + 1
        if (line !== label) partial = true
      } else partial = true
      continue
    }
    if (!entry.ref) continue
    const data = parsed.controls[controlIds.get(entry.backendDOMNodeId) ?? '']
    if (!data || controls.length >= SURFACE_LIMITS.webControls || isRestricted(label)) {
      partial = true
      continue
    }
    try {
      if (data.type === 'link') {
        const destination = webAddress(data.href, source)
        if (destination === source || controls.some((c) => c.destination === destination)) continue
        controls.push({ action: 'link', label, key: entry.ref, destination })
      } else {
        const destination = data.action
          ? webAddress(data.action, source)
          : new URL(source).origin + new URL(source).pathname
        if (new URL(destination).origin !== new URL(source).origin) throw new SurfaceError()
        searchAddress(destination, data.name, 'check')
        fields.set(entry.ref, data.name)
        controls.push({ action: 'search', label, key: entry.ref, destination })
      }
    } catch {
      partial = true
    }
  }
  if (!text.length && !controls.length) {
    throw new SurfaceError(
      '공개 본문이나 링크를 찾지 못했습니다. 로그인이나 스크립트가 필요한 페이지는 지원하지 않습니다.'
    )
  }
  return {
    view: {
      kind: 'web',
      version: randomUUID(),
      title: parsed.title && !isPrivate(parsed.title) ? parsed.title : new URL(source).hostname,
      source,
      text: text.join('\n'),
      controls,
      partial,
      capturedAt: Date.now()
    },
    fields
  }
}

export function redirectPage(
  source: string,
  response: Extract<WebResponse, { kind: 'redirect' }>
): WebPage {
  if (source === response.next)
    throw new SurfaceError('사이트에서 같은 주소로 다시 이동을 요청했습니다.')
  return {
    view: {
      version: randomUUID(),
      kind: 'web',
      title: '사이트가 다른 주소로 이동을 요청했습니다',
      source,
      text: '아직 다음 주소에는 접속하지 않았습니다.',
      redirect: true,
      controls: [
        { key: '@e1', action: 'link', label: '이동할 주소 확인', destination: response.next }
      ],
      partial: false,
      capturedAt: Date.now()
    },
    fields: new Map()
  }
}
