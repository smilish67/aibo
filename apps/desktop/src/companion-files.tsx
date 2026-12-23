// Interaction reference only (2026-12-20), Block Buzz App, Apache-2.0:
// https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/MessageComposer.tsx
// https://github.com/block/buzz-app/blob/2ecd784879b0f5cfadf6aef8688822404c5395dd/src/features/messages/ComposerAttachments.tsx
// Native picker, file paste and per-file recovery. Here Core saves personal
// project material independently of sending a question. No upstream code.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type RefObject
} from 'react'
import { Paperclip, RotateCw, X } from 'lucide-react'
import { projectPath, RequestError } from '@aibo/client'
import { Id, type BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { type RefChip, useHost } from './shared'
import './companion-files.css'

const limit = 32 * 1024 * 1024
const tooLarge = tr('Over 32 MiB')
export const maxRefs = 256 // Core instruction blockIds limit
type Upload = {
  id: string
  project: string
  slot: string
  name: string
  error?: string
  saved?: RefChip
}

function transferFiles(data: DataTransfer) {
  const items = Array.from(data.items).filter((item) => item.kind === 'file')
  if (!items.length) return Array.from(data.files)
  return items.map((item) => (item.webkitGetAsEntry?.()?.isDirectory ? null : item.getAsFile()))
}

export function useCompanionFiles(
  slot: string,
  refs: RefChip[],
  input: RefObject<HTMLTextAreaElement | null>,
  onAttach: () => void
) {
  const { client, workspace, projectId, projects, writable, chooseRefs, notify } = useHost()
  const [uploads, setUploads] = useState<Upload[]>([])
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const files = useRef(new Map<string, File>())
  const running = useRef(new Map<string, AbortController>())
  const active = uploads.filter((item) => item.slot === slot)
  const overLimit = refs.length > maxRefs
  const unavailable = !writable
    ? tr("Guests can't attach files.")
    : !projectId
      ? tr('Create or choose a project at the left, then attach files.')
      : ''

  function release(id: string) {
    running.current.get(id)?.abort()
    running.current.delete(id)
    files.current.delete(id)
  }
  useLayoutEffect(
    () => () => {
      for (const id of files.current.keys()) release(id)
    },
    []
  )

  // chooseRefs replaces the list in the *currently selected area*. Keep only
  // chip metadata for background successes until the original area is visible.
  useLayoutEffect(() => {
    const remove = new Set<string>()
    const next = [...refs]
    for (const item of uploads) {
      if (!writable || !projects.some((p) => p.id === item.project)) {
        release(item.id)
        remove.add(item.id)
      } else if (item.slot === slot && item.saved) {
        const chip = item.saved
        if (!next.some((r) => r.id === chip.id)) next.push(chip)
        remove.add(item.id)
      }
    }
    if (next.length !== refs.length && projectId) chooseRefs(projectId, next)
    if (remove.size) setUploads((list) => list.filter((item) => !remove.has(item.id)))
  }, [uploads, slot, projectId, projects, writable, refs, chooseRefs])

  function update(id: string, patch: Partial<Upload>) {
    setUploads((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  useEffect(() => {
    async function save({ id, project }: Upload, file: File) {
      const controller = new AbortController()
      running.current.set(id, controller)
      try {
        const form = new FormData()
        form.set('file', file)
        const card = await client.request<BoardCard>(
          projectPath(workspace.id, project) + '/companion-files?requestId=' + id,
          { method: 'POST', body: form, signal: controller.signal }
        )
        if (controller.signal.aborted) return
        if (
          !Id.safeParse(card?.id).success ||
          card.projectId !== project ||
          card.cardType !== 'material' ||
          card.personal !== true ||
          !Id.safeParse(card.payload?.attachmentId).success ||
          typeof card.payload.title !== 'string' ||
          !card.payload.title.trim()
        )
          throw Error('Invalid companion file')
        files.current.delete(id)
        update(id, { saved: { id: card.id, title: card.payload.title } })
      } catch (e) {
        if (controller.signal.aborted) return
        const status = e instanceof RequestError ? e.status : 0
        if (status === 413) files.current.delete(id)
        update(id, {
          error: status === 413 ? tooLarge : status === 403 ? tr('No access') : tr('Not saved')
        })
      } finally {
        running.current.delete(id)
      }
    }
    for (const item of uploads) {
      if (running.current.size >= 3) break
      const file = files.current.get(item.id)
      if (file && !item.error && !running.current.has(item.id)) void save(item, file)
    }
  }, [client, workspace.id, uploads])

  function attach(batch: (File | null)[]) {
    if (unavailable || !projectId) return notify(unavailable)
    const added: Upload[] = []
    for (const file of batch) {
      if (!file) {
        notify(tr('Choose files, not a folder.'))
        continue
      }
      const id = crypto.randomUUID()
      const error = file.size > limit ? tooLarge : undefined
      if (!error) files.current.set(id, file)
      added.push({ id, project: projectId, slot, name: file.name, error })
    }
    if (added.length) onAttach()
    setUploads((list) => [...list, ...added])
  }

  function drag(e: DragEvent) {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }
  const panel = {
    'data-file-drop': dragging
      ? unavailable || tr('Drop to keep it privately in your project')
      : undefined,
    onDragEnter: drag,
    onDragOver: drag,
    onDragLeave(e: DragEvent) {
      if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
        setDragging(false)
    },
    onDrop(e: DragEvent) {
      setDragging(false)
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      e.stopPropagation()
      attach(transferFiles(e.dataTransfer))
    },
    onPaste(e: ClipboardEvent) {
      const batch = transferFiles(e.clipboardData)
      if (!batch.length) return
      e.preventDefault()
      e.stopPropagation()
      attach(batch)
    }
  }
  const button = (
    <>
      <input
        key={slot}
        type="file"
        multiple
        hidden
        ref={picker}
        disabled={!!unavailable}
        onChange={(e) => {
          attach(Array.from(e.currentTarget.files ?? []))
          e.currentTarget.value = ''
          input.current?.focus()
        }}
      />
      <button
        type="button"
        aria-label={tr('Hand Aibo a file')}
        disabled={!writable}
        title={unavailable || tr('Hand Aibo a file · only you see it (32 MiB each)')}
        onClick={() => (unavailable ? notify(unavailable) : picker.current?.click())}
      >
        <Paperclip aria-hidden="true" />
      </button>
    </>
  )
  const rows = (
    <>
      {overLimit && (
        <small role="alert">
          {tr('Keep it to {maxRefs} {maxRefs/reference/references} or fewer.', { maxRefs })}
        </small>
      )}
      {active.map(({ id, name, error }) => (
        <div className="d-file-transfer" key={id}>
          <bdi className="d-truncate" title={name}>
            {name}
          </bdi>
          <small role={error ? 'alert' : 'status'}>{error || tr('Saving…')}</small>
          {error && error !== tooLarge && (
            <button
              type="button"
              title={tr('Try again')}
              aria-label={tr('Try {name} again', { name })}
              onClick={() => {
                update(id, { error: undefined })
                input.current?.focus()
              }}
            >
              <RotateCw aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            title={tr('Skip')}
            aria-label={tr('Skip {name}', { name })}
            onClick={() => {
              release(id)
              setUploads((list) => list.filter((item) => item.id !== id))
              input.current?.focus()
            }}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      ))}
    </>
  )
  return { panel, button, rows, pending: active.length > 0 || overLimit }
}
