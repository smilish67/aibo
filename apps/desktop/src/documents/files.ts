import type { AiboClient } from '@aibo/protocol'
import type { DocumentHandle, DocumentMode } from '@aibo/canvas-bridge'
import { Told, tr } from '@aibo/words'
import { b64 } from './sync'

export function documentLink(workspace: string, project: string, document: string, mode: DocumentMode) {
  const address = new URL('/', window.location.origin)
  address.search = new URLSearchParams({ workspace, project, document, mode }).toString()
  return address.href
}
export async function loadAsset(
  client: Pick<AiboClient, 'request'>,
  path: string,
  key: string,
  signal: AbortSignal
) {
  const meta = await client.request<{ id: string } | null>(
    path + '/document-assets?key=' + encodeURIComponent(key),
    { signal }
  )
  if (!meta) return null
  const received = await fetch(path + '/files/' + encodeURIComponent(meta.id), {
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal
  })
  if (!received.ok) throw new Told(tr("Can't open the attachment."))
  return received.blob()
}
export type Format = 'markdown' | 'html' | 'snapshot'
export async function exportDocument(
  editor: DocumentHandle,
  title: string,
  mode: DocumentMode,
  format: Format
) {
  let blob: Blob
  let ext: string
  if (format === 'snapshot') {
    const { data, plainText } = editor.snapshot()
    blob = new Blob(
      [
        JSON.stringify({
          format: 'aibo.document',
          version: 1,
          title,
          mode,
          snapshot: b64(data),
          plainText
        })
      ],
      { type: 'application/json' }
    )
    ext = 'aibo.json'
  } else {
    if (!editor.exportFile) throw new Told(tr("Converting documents isn't supported."))
    blob = await editor.exportFile(format)
    const magic = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
    ext =
      magic[0] === 80 && magic[1] === 75 && magic[2] === 3 && magic[3] === 4
        ? 'zip'
        : format === 'markdown'
          ? 'md'
          : 'html'
  }
  saveFile(blob, title, ext)
}
export function saveFile(blob: Blob, title: string, ext: string) {
  const a = document.createElement('a')
  a.download =
    (title
      .replace(/[.\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .trim()
      .slice(0, 70) || tr('Untitled')) +
    '.' +
    ext
  a.href = URL.createObjectURL(blob)
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}
