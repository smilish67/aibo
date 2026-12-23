/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Reworked upload status, retry and removal controls for Aibo multipart uploads and object URLs.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ComposerAttachments.tsx
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useEffect, useLayoutEffect, useState } from 'react'
import { FileText, Download, X, RotateCw } from 'lucide-react'
import { tr } from '@aibo/words'
import { Overlay } from '../shared.tsx'
import { viewerHeaders, type Chat, type FileInfo } from '../feed.ts'
import type { Upload } from './transfers.ts'
import type { useDraft } from './preferences.ts'

const size = (bytes: number) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? Math.ceil(bytes / 1024) + ' KB'
      : (bytes / 1048576).toFixed(1) + ' MB'
export function useUploads(chat: Chat, editor: ReturnType<typeof useDraft>) {
  const [error, fail] = useState('')
  const [dragging, drag] = useState(false)
  const { outbox, parent } = chat
  const tray = outbox.tray(parent)
  const { items: uploads, previews } = tray
  // A successful transfer belongs to its draft, not the textarea instance
  // that started it. Only the active editor may commit the uploaded IDs.
  useLayoutEffect(() => {
    const ready = uploads.flatMap((item) => (item.ready ? [item.ready] : []))
    if (!ready.length || outbox.revoked || editor.conflict || !editor.ready()) return
    const files = editor.current.current.files
    const added = ready.filter((f) => !files.some((item) => item.id === f.id))
    if (added.length + files.length > 8) {
      fail(tr('There is no room for more. Remove a file first.'))
      return
    }
    if (added.length) editor.change({ files: [...files, ...added] })
    tray.items = tray.items.filter((item) => !item.ready)
    outbox.change()
  }, [uploads, editor.conflict, editor.draft.files])
  function remove(item: Upload) {
    item.controller.abort()
    if (item.ready) previews.delete(item.ready.id)
    tray.items = tray.items.filter((u) => u !== item)
    outbox.change()
  }
  async function upload(file: File) {
    const item: Upload = { file, controller: new AbortController() }
    tray.items = [...tray.items, item]
    outbox.change()
    const data = new FormData()
    data.append('file', file)
    const signal = item.controller.signal
    try {
      const f = await chat.p.client.request<FileInfo>(chat.path + '/attachments', {
        method: 'POST',
        headers: viewerHeaders(chat.p, chat.room),
        body: data,
        signal
      })
      if (signal.aborted) return
      previews.set(f.id, file)
      tray.items = tray.items.map((u) => (u === item ? { ...u, ready: f } : u))
      outbox.change()
    } catch (e) {
      if (signal.aborted) return
      const status = (e as { status?: number }).status
      const error =
        status === 413
          ? tr('Over 32 MB.')
          : status === 403 || status === 404
            ? tr('You may not attach files.')
            : tr('Upload failed · check the connection.')
      tray.items = tray.items.map((u) => (u === item ? { ...u, error } : u))
      outbox.change()
      if (status === 403 || status === 404) chat.w.reload()
    }
  }
  function add(files: FileList) {
    const free = Math.max(0, 8 - tray.items.length - editor.current.current.files.length)
    fail(files.length > free ? tr('You can attach up to 8 at a time.') : '')
    for (const file of Array.from(files).slice(0, free)) void upload(file)
  }
  return {
    add,
    dragging,
    drag,
    blocked: !!uploads.length,
    clear: () => {
      previews.clear()
      fail('')
    },
    tray: (
      <>
        {error && (
          <div role="alert">
            {error}
            <button onClick={() => fail('')} aria-label={tr('Close notice')}>
              <X />
            </button>
          </div>
        )}
        {uploads.some((item) => !item.ready) && (
          <small>{tr('If you reload before the upload ends, attach the file again.')}</small>
        )}
        <div className="bz-files">
          {editor.draft.files.map((f) => (
            <div key={f.id}>
              <Preview file={previews.get(f.id)} />
              <span>
                {f.filename}
                <small>{tr('{size} · ready', { size: size(f.sizeBytes) })}</small>
              </span>
              <button
                aria-label={tr('Remove {filename}', { filename: f.filename })}
                onClick={() => {
                  previews.delete(f.id)
                  editor.change({ files: editor.draft.files.filter((x) => x.id !== f.id) })
                }}
              >
                <X />
              </button>
            </div>
          ))}
          {uploads.map((item, i) => (
            <div key={i}>
              <Preview file={item.file} />
              <span>
                {item.file.name}
                <small role="status">
                  {size(item.file.size)} ·{' '}
                  {item.error ? tr('Failed') : item.ready ? tr('Ready') : tr('Uploading…')}
                </small>
              </span>
              {item.error && (
                <>
                  <small role="alert">{item.error}</small>
                  {item.file.size <= 32 * 1024 * 1024 && (
                    <button
                      aria-label={tr('Try {name} again', { name: item.file.name })}
                      onClick={() => {
                        remove(item)
                        void upload(item.file)
                      }}
                    >
                      <RotateCw />
                    </button>
                  )}
                </>
              )}
              <button
                aria-label={tr('Remove {name}', { name: item.file.name })}
                onClick={() => remove(item)}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
      </>
    )
  }
}
function Preview({ file }: { file?: File }) {
  const [src, set] = useState('')
  useEffect(() => {
    if (!file || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
      set('')
      return
    }
    const url = URL.createObjectURL(file)
    set(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return src ? <img src={src} alt="" /> : <FileText />
}
export function Attachment({ path, file }: { path: string; file: FileInfo }) {
  const [open, show] = useState(false)
  const url = path + '/attachments/' + file.id
  const link = (
    <a className="aw-file" href={url} download={file.filename}>
      <Download />
      {file.filename} · {size(file.sizeBytes)}
    </a>
  )
  return (
    <div className="bz-attachment">
      {file.mimeType.startsWith('image/') && (
        <button
          aria-label={tr('Preview {filename}', { filename: file.filename })}
          onClick={() => show(true)}
        >
          <img src={url} alt={file.filename} loading="lazy" />
        </button>
      )}
      {link}
      {open && (
        <Overlay title={file.filename} close={() => show(false)}>
          <div className="aw-pad">
            <img src={url} alt={file.filename} />
            {link}
          </div>
        </Overlay>
      )}
    </div>
  )
}
