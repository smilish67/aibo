// Adapted 2026-12-18 from AFFiNE's exportDoc by toeverything contributors (MIT).
// https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/components/hooks/affine/use-export-page.ts
// Host owns download and clipboard. Keep resources in the current document's blob store.
import {
  MarkdownAdapter,
  HtmlAdapter,
  PlainTextAdapter,
  titleMiddleware
} from '@blocksuite/affine/shared/adapters'
import { createAssetsArchive } from '@blocksuite/affine/widgets/linked-doc'
import { webLink } from './url.ts'
import type { Store } from '@blocksuite/store'
import { Told, tr } from '@aibo/words'
import { maxFileSize, pageNote } from './document.ts'

function offlineHtml(file: string) {
  // A document without a browsing context cannot execute scripts or load
  // resources while parsing an adapter's output. Keep only local image assets.
  const doc = document.implementation.createHTMLDocument()
  doc.documentElement.innerHTML = file
  doc
    .querySelectorAll(
      'base,link,meta:not([charset]),script,iframe,object,embed,svg,math,form,template,video,audio,source'
    )
    .forEach((el) => el.remove())
  for (const el of doc.querySelectorAll('*')) {
    for (const { name, value } of Array.from(el.attributes)) {
      if (name === 'href' && el.localName === 'a' && webLink(value)) {
        el.setAttribute('rel', 'noopener noreferrer')
        continue
      }
      if (
        name === 'src' &&
        el.localName === 'img' &&
        /^assets\/[\w-]{43}=\.[a-z0-9]{1,12}$/i.test(value)
      )
        continue
      if (
        /^(on|src|href|xlink:|ping|poster|background|action|formaction)/i.test(name) ||
        (name === 'style' && /url\s*\(|@import|\\/i.test(value))
      )
        el.removeAttribute(name)
    }
  }
  const policy = doc.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content =
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
  doc.head.prepend(policy)
  return '<!doctype html>\n' + doc.documentElement.outerHTML
}

function archiveName(input: unknown, used: Set<string>) {
  const safe =
    String(input ?? '')
      .normalize()
      .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_')
      .replace(/^[ .]+|[ .]+$/g, '')
      .slice(0, 72) || tr('Attached files')
  const dot = safe.lastIndexOf('.')
  const base = dot > 0 ? safe.slice(0, dot) : safe
  const ext = dot > 0 ? safe.slice(dot) : ''
  let name = safe
  for (let i = 2; used.has(name.toLowerCase()); i++) name = base + ' (' + i + ')' + ext
  used.add(name.toLowerCase())
  return name
}

export function conversions(store: Store, lifetime: AbortSignal) {
  async function convert(format: 'markdown' | 'html') {
    lifetime.throwIfAborted()
    const job = store.getTransformer([titleMiddleware(store.workspace.meta.docMetas)])
    try {
      const snapshot = job.docToSnapshot(store)
      if (!snapshot) throw new Told(tr("Can't convert the document."))
      // Keep both forms as a literal label in the export copy. In particular,
      // never follow a synced reference through the adapter's document CRUD.
      job.walk(snapshot, (block) => {
        if (block.flavour !== 'affine:embed-linked-doc' && block.flavour !== 'affine:embed-synced-doc')
          return
        const meta = store.workspace.meta.docMetas.find(
          (doc) => doc.id !== store.id && doc.id === block.props.pageId
        )
        const insert = meta ? meta.title || tr('Untitled') : tr("A document you can't open")
        block.flavour = 'affine:paragraph'
        block.props = { type: 'text', text: { delta: [{ insert }] } }
        block.children = []
      })
      const title = store.meta?.title ?? ''
      // Only the export copy gets a title. The Markdown adapter serializes it
      // as a heading of literal text, including angle brackets and asterisks.
      snapshot.blocks.props.title = { delta: title ? [{ insert: title }] : [] }
      const Adapter = format === 'markdown' ? MarkdownAdapter : HtmlAdapter
      const result = await new Adapter(job, store.provider).fromBlockSnapshot({
        snapshot: snapshot.blocks,
        assets: job.assetsManager
      })
      if (format === 'html') {
        // BlockSuite's fromDocSnapshot interpolates the raw title into markup.
        // https://unpkg.com/@blocksuite/affine-shared@0.22.4/src/adapters/html/html.ts
        // Serialize as a text node and keep literal replacement tokens (e.g. dollar signs) intact.
        const heading = document.createElement('h1')
        const tab = document.createElement('title')
        heading.textContent = tab.textContent = title
        result.file = result.file
          .replace('<head>', () => '<head><meta charset="utf-8">' + tab.outerHTML)
          .replace('<!--BlockSuiteDocTitlePlaceholder-->', () => (title ? heading.outerHTML : ''))
        result.file = offlineHtml(result.file)
      }
      lifetime.throwIfAborted()
      // Transformer.dispose() clears its map, even when the caller still
      // needs the binary payloads to construct a ZIP.
      return { ...result, assets: new Map(job.assets) }
    } finally {
      job[Symbol.dispose]()
    }
  }
  async function exportFile(format: 'markdown' | 'html') {
    const { file, assetsIds, assets } = await convert(format)
    const attachments = store.getBlocksByFlavour('affine:attachment').map(({ model }) => {
      const { name, sourceId } = model.props as { name: string; sourceId: string }
      return { name, sourceId }
    })
    // Markdown skips missing images silently. Check the original sources
    // as well and include any image that only appears on the canvas.
    const images = store
      .getBlocksByFlavour('affine:image')
      .map(({ model }) => (model.props as { sourceId: string }).sourceId)
    const ids = new Set([...assetsIds, ...images])
    for (const id of ids) {
      if (assets.has(id)) continue
      const blob = await store.blobSync.get(id)
      if (!blob) throw new Told(tr("Couldn't load the picture."))
      assets.set(id, blob)
    }
    const type = 'text/' + format
    if (!ids.size && !attachments.length) return new Blob([file], { type })
    const zip = await createAssetsArchive(assets, [...ids])
    const names = new Set<string>()
    const links: string[] = []
    for (const { sourceId, name } of attachments) {
      lifetime.throwIfAborted()
      const blob = await store.blobSync.get(sourceId)
      if (!blob) throw new Told(tr("Couldn't load the attached file."))
      const filename = archiveName(name, names)
      await zip.folder('attachments').file(filename, blob)
      const path =
        'attachments/' + encodeURIComponent(filename).replaceAll('(', '%28').replaceAll(')', '%29')
      if (format === 'html') {
        const a = document.createElement('a')
        a.download = filename
        a.setAttribute('href', path)
        a.textContent = filename
        links.push('<li>' + a.outerHTML + '</li>')
      } else {
        const label = filename.replace(/([\\\[\]*_<>])/g, '\\$1')
        links.push('- [' + label + '](' + path + ')')
      }
    }
    let body = file
    if (links.length)
      body =
        format === 'html'
          ? file.replace(
              '</body>',
              () => '<h2>' + tr('Attachments') + '</h2><ul>' + links.join('') + '</ul></body>'
            )
          : file + '\n## ' + tr('Attachments') + '\n\n' + links.join('\n') + '\n'
    lifetime.throwIfAborted()
    await zip.file(format === 'markdown' ? 'index.md' : 'index.html', new Blob([body], { type }))
    return zip.generate()
  }
  // https://unpkg.com/@blocksuite/affine-widget-linked-doc@0.22.4/src/transformers/markdown.ts
  // Convert into a slice inside this document. Never create an untracked workspace doc.
  async function importFile(file: File, isCurrentView: () => boolean) {
    if (store.readonly || lifetime.aborted || !isCurrentView()) return
    const job = store.getTransformer()
    try {
      if (file.size > maxFileSize) throw new Told(tr('You can add files up to 32 MB.'))
      const Adapter = /\.html?$/i.test(file.name)
        ? HtmlAdapter
        : /\.txt$/i.test(file.name)
          ? PlainTextAdapter
          : MarkdownAdapter
      const source = await file.text()
      if (!isCurrentView()) return
      const slice = await new Adapter(job, store.provider).toSliceSnapshot({
        file: source,
        assets: job.assetsManager,
        workspaceId: store.workspace.id,
        pageId: store.id
      })
      if (!slice) throw new Told(tr('There is nothing to bring in.'))
      lifetime.throwIfAborted()
      if (!isCurrentView()) return
      const note = pageNote(store)
      const first = note.children[0]
      const blank =
        note.children.length === 1 &&
        first.flavour === 'affine:paragraph' &&
        !first.text?.length &&
        !first.children.length
      store.captureSync()
      for (const block of slice.content.flatMap((node) => node.children)) {
        lifetime.throwIfAborted()
        if (!(await job.snapshotToBlock(block, store, note.id)))
          throw new Told(tr("Some blocks couldn't be brought in."))
        if (!isCurrentView()) return
      }
      if (blank && !first.text?.length && note.children.length > 1) store.deleteBlock(first)
      store.captureSync()
    } finally {
      job[Symbol.dispose]()
    }
  }
  return {
    importFile,
    exportFile,
    markdown: async () => (await convert('markdown')).file,
    html: async () => (await convert('html')).file
  }
}
