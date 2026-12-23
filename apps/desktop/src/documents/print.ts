// Page export adapted 2026-12-18 from AFFiNE and BlockSuite by TOEVERYTHING
// and contributors (MIT, see LICENSES/AFFiNE-MIT.txt). Use the active view,
// including Aibo's separately managed heading. Keep siblings and other
// projects entirely outside the exported document.
// https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/components/hooks/affine/use-export-page.ts
// https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/utils/print-to-pdf.ts
// https://unpkg.com/@blocksuite/affine-block-surface@0.22.4/src/extensions/export-manager/export-manager.ts
import { language, Told, tr } from '@aibo/words'
import { saveFile } from './files'

const layout = `
html,body{color-scheme:light!important;background:white!important;margin:0;padding:0;height:auto!important;overflow:visible!important;color:#121722}
article.aibo-document {display:block; height:auto; width:100%; margin:0; padding:42px; --affine-text-primary-color:#121722!important; --affine-text-secondary-color:#414653!important; --affine-text-disable-color:#565d6b!important; --affine-background-primary-color:white!important;--affine-background-secondary-color:#f3f5f7!important;--affine-background-code-block:#f4f5f8!important;--affine-icon-color:#303747!important;--affine-border-color:#c0c4ce!important;background:#fff!important;color:#121722!important;--affine-editor-side-padding:0px!important;--affine-editor-bottom-padding:0px!important}
article h1.aibo-export-title{font:700 32px/1.4 system-ui,sans-serif;margin:0 0 24px;white-space:pre-wrap;overflow-wrap:anywhere}
article .affine-page-viewport, article editor-host, article affine-page-root, article .affine-page-root-block-container{height:auto!important;max-height:none!important;overflow:visible!important;min-height:0!important; padding:0!important; margin:0!important}
article .affine-page-viewport {container-type:normal!important}
article .aibo-card-header .aibo-card-title{white-space:normal;overflow-wrap:anywhere}
article button,article [role=toolbar],article [data-html2canvas-ignore],article .affine-note-block-mask,article .affine-placeholder,article [class*=placeholder],article [hidden] {display:none!important}
article *{caret-color:transparent!important; animation:none!important;transition:none!important;print-color-adjust:exact}
img,pre,table{max-width:100%;break-inside:avoid}h1,h2,h3{break-after:avoid}
@page{margin:16mm}
@media print{article.aibo-document{padding:0}}
`
function renderPage(frame: HTMLIFrameElement, page: HTMLElement, title: string) {
  const output = frame.contentDocument!
  output.title = title
  const css = output.createElement('style')
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules)
        if (!(rule instanceof CSSImportRule)) css.append(rule.cssText + '\n')
    } catch {
      /* Ignore foreign stylesheets. Never load third-party resources to print. */
    }
  }
  css.append(layout)
  output.head.append(css)
  const content = output.createElement('article')
  content.className = 'aibo-document'
  content.lang = language()
  content.dataset.theme = 'dark'
  const heading = output.createElement('h1')
  heading.className = 'aibo-export-title'
  heading.textContent = title
  const copy = output.importNode(page, true)
  const original = page.querySelectorAll('canvas')
  copy.querySelectorAll('canvas').forEach((canvas, i) => {
    const src = original[i]
    if (src?.width && src.height) canvas.getContext('2d')?.drawImage(src, 0, 0)
  })
  // Keep the visible reference as plain text before stripping controls and child editors.
  for (const button of copy.querySelectorAll(
    'aibo-page-card > .aibo-card-header > button.aibo-card-title'
  )) {
    const label = output.createElement('span')
    label.className = 'aibo-card-title'
    label.textContent = button.textContent?.trim() ?? ''
    button.replaceWith(label)
  }
  copy
    .querySelectorAll(
      'script,iframe,object,embed,video,audio,form,style,link,button,[role=toolbar],affine-drag-handle-widget,affine-format-bar-widget,.aibo-card-body,.aibo-card-status,[data-aibo-embedded]'
    )
    .forEach((el) => el.remove())
  for (const el of copy.querySelectorAll('*')) {
    for (const name of el.getAttributeNames()) {
      if (/^on|^(srcdoc|srcset|autofocus|contenteditable|tabindex|nonce|href|xlink:href)$/i.test(name))
        el.removeAttribute(name)
    }
    if (
      el.hasAttribute('src') &&
      !(el.tagName === 'IMG' && /^(blob:|data:image\/)/.test(el.getAttribute('src')!))
    )
      el.removeAttribute('src')
  }
  content.append(heading, copy)
  output.body.replaceChildren(content)
  return content
}

export async function deliverPage(root: HTMLElement, title: string, action: 'print' | 'png') {
  const page = root.querySelector<HTMLElement>('.affine-page-viewport')
  if (!page || page.closest('[hidden]')) return
  const frame = document.createElement('iframe')
  frame.title = tr('Document export')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
  frame.style.cssText =
    'position:fixed;top:0;left:-9999px;width:900px;height:800px;border:none;pointer-events:none;'
  document.body.append(frame)
  try {
    const content = renderPage(frame, page, title)
    await frame.contentDocument!.fonts.ready
    await Promise.all(
      [...content.querySelectorAll<HTMLImageElement>('img[src]')].map((im) => {
        im.loading = 'eager'
        return im.decode()
      })
    )
    if (!page.isConnected || page.closest('[hidden]')) return
    if (action === 'print') {
      const view = frame.contentWindow!
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 90000)
        view.addEventListener(
          'afterprint',
          () => {
            clearTimeout(timer)
            resolve()
          },
          { once: true }
        )
        try {
          view.print()
        } catch (e) {
          clearTimeout(timer)
          reject(e)
        }
      })
      return
    }
    const width = Math.ceil(content.scrollWidth)
    const height = Math.ceil(content.scrollHeight)
    if (width < 1 || height < 1 || height > 30000 || width > 12000 || width * height > 24_000_000)
      throw new Told(tr('The document is too long for one picture. Print it instead.'))
    const html2canvas = (await import('html2canvas')).default
    const canvas = await html2canvas(content, {
      backgroundColor: '#fff',
      width,
      height,
      scale: Math.min(2, Math.sqrt(24_000_000 / (width * height)), 30000 / height),
      logging: false,
      allowTaint: false,
      useCORS: false
    })
    const file = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    canvas.width = canvas.height = 0
    if (!file) throw new Told(tr("Can't make a picture. Print it instead."))
    if (page.isConnected && !page.closest('[hidden]')) saveFile(file, title, 'png')
  } finally {
    frame.remove()
  }
}
