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
import type { Store } from '@blocksuite/store'
import { maxFileSize, pageNote } from './document.ts'

export function conversions(store: Store, lifetime: AbortSignal) {
  async function convert(format: 'markdown' | 'html') {
    lifetime.throwIfAborted()
    const job = store.getTransformer([titleMiddleware(store.workspace.meta.docMetas)])
    try {
      const snapshot = job.docToSnapshot(store)
      if (!snapshot) throw Error('문서를 변환할 수 없습니다.')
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
      }
      lifetime.throwIfAborted()
      return { ...result, assets: job.assets }
    } finally {
      job[Symbol.dispose]()
    }
  }
  async function exportFile(format: 'markdown' | 'html') {
    const { file, assetsIds, assets } = await convert(format)
    const content = new Blob([file], { type: 'text/' + format })
    if (!assetsIds.length) return content
    if (!assets) throw Error('첨부 파일이 없습니다.')
    const zip = await createAssetsArchive(assets, assetsIds)
    await zip.file(format === 'markdown' ? 'index.md' : 'index.html', content)
    return zip.generate()
  }
  // https://unpkg.com/@blocksuite/affine-widget-linked-doc@0.22.4/src/transformers/markdown.ts
  // Convert into a slice inside this document. Never create an untracked workspace doc.
  async function importFile(file: File) {
    if (store.readonly || lifetime.aborted) return
    const job = store.getTransformer()
    try {
      if (file.size > maxFileSize) throw Error('파일은 32MB까지 추가할 수 있습니다.')
      const Adapter = /\.html?$/i.test(file.name)
        ? HtmlAdapter
        : /\.txt$/i.test(file.name)
          ? PlainTextAdapter
          : MarkdownAdapter
      const slice = await new Adapter(job, store.provider).toSliceSnapshot({
        file: await file.text(),
        assets: job.assetsManager,
        workspaceId: store.workspace.id,
        pageId: store.id
      })
      if (!slice) throw Error('가져올 내용이 없습니다.')
      lifetime.throwIfAborted()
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
          throw Error('일부 블록을 가져오지 못했습니다.')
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
