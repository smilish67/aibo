/*
 * Buzz App, Block, Inc. and Buzz contributors. Apache-2.0.
 * Changed for Aibo on 2026-12-18. Reworked upload status, retry and removal controls for Aibo multipart uploads and object URLs.
 * https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ComposerAttachments.tsx
 * See docs/ux/buzz-implementation.md for scope and NOTICE.
 */
import { useEffect, useState } from 'react'
import { FileText, Download, X, RotateCw } from 'lucide-react'
import { Overlay } from '../shared.tsx'
import type { Chat, FileInfo } from '../feed.ts'
import type { useDraft } from './preferences.ts'

const size = (bytes: number) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? Math.ceil(bytes / 1024) + ' KB'
      : (bytes / 1048576).toFixed(1) + ' MB'
type Upload = { file: File; error?: string; controller: AbortController }
export function useUploads(chat: Chat, editor: ReturnType<typeof useDraft>) {
  const [uploads, set] = useState<Upload[]>([])
  const [error, fail] = useState('')
  const [dragging, drag] = useState(false)
  const [controllers] = useState(new Set<AbortController>())
  const [previews] = useState(new Map<string, File>())
  useEffect(
    () => () => {
      for (const controller of controllers) controller.abort()
      controllers.clear()
      previews.clear()
    },
    [previews, controllers]
  )
  function remove(item: Upload) {
    item.controller.abort()
    set((old) => old.filter((u) => u !== item))
  }
  async function upload(file: File) {
    const item: Upload = { file, controller: new AbortController() }
    controllers.add(item.controller)
    set((old) => [...old, item])
    const data = new FormData()
    data.append('file', file)
    const signal = item.controller.signal
    try {
      const f = await chat.p.client.request<FileInfo>(chat.path + '/attachments', {
        method: 'POST',
        body: data,
        signal
      })
      if (signal.aborted) return
      previews.set(f.id, file)
      editor.change({ files: [...editor.current.current.files, f] })
      remove(item)
    } catch (e) {
      if (signal.aborted) return
      const status = (e as { status?: number }).status
      const error =
        status === 413
          ? '32 MB를 초과했습니다.'
          : status === 403 || status === 404
            ? '첨부 권한이 없습니다.'
            : '업로드 실패 · 연결을 확인하세요.'
      set((old) => old.map((u) => (u === item ? { ...u, error } : u)))
    } finally {
      controllers.delete(item.controller)
    }
  }
  function add(files: FileList) {
    const free = Math.max(0, 8 - uploads.length - editor.current.current.files.length)
    fail(files.length > free ? '한 번에 8개까지 첨부할 수 있습니다.' : '')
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
            <button onClick={() => fail('')} aria-label="알림 닫기">
              <X />
            </button>
          </div>
        )}
        <div className="bz-files">
          {editor.draft.files.map((f) => (
            <div key={f.id}>
              <Preview file={previews.get(f.id)} />
              <span>
                {f.filename}
                <small>{size(f.sizeBytes)} · 준비됨</small>
              </span>
              <button
                aria-label={f.filename + ' 제거'}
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
                  {size(item.file.size)} · {item.error ? '실패' : '업로드 중…'}
                </small>
              </span>
              {item.error && (
                <>
                  <small role="alert">{item.error}</small>
                  {item.file.size <= 32 * 1024 * 1024 && (
                    <button
                      aria-label={item.file.name + ' 다시 시도'}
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
              <button aria-label={item.file.name + ' 제거'} onClick={() => remove(item)}>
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
        <button aria-label={file.filename + ' 미리 보기'} onClick={() => show(true)}>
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
