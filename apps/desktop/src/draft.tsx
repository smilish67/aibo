import { useRef, useState, type ReactNode } from 'react'
import { post, RequestError } from '@aibo/client'
import { Id, type BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { documentLink } from './documents/files'
import { Report } from './report'
import { failure, string, updated, useHost } from './shared'
import type { TabDraft } from './surfaces'
import './draft.css'

type Edit = TabDraft & { title?: string }
type Scope = { workspace: string; project: string; revision: number; expires: number; token: string }
type Props = {
  card: BoardCard
  path: string
  refresh: () => void
  edit?: Edit
  write: (edit?: Edit) => void
  rename: (title: string) => void
  children: ReactNode
}

export function DraftReport({ card, path, refresh, edit, write, rename, children }: Props) {
  const { client, workspace, notify } = useHost()
  const [scope, setScope] = useState<Scope>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  const start = useRef<HTMLButtonElement>(null)
  const title = string(card.payload.title)
  const text = string(card.payload.text)
  const url = path + '/drafts/' + encodeURIComponent(card.id)
  const conflict = edit && edit.revision !== card.revision
  const shared = Id.safeParse((card.payload.shared as { id?: unknown } | undefined)?.id)
  function close() {
    setScope(undefined)
    setError('')
    write(undefined)
    requestAnimationFrame(() => start.current?.focus())
  }
  async function submit(job: () => Promise<void>) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      await job()
    } catch (e) {
      setScope(undefined)
      const code = e instanceof RequestError ? e.code : ''
      setError(
        code === 'stale_draft'
          ? tr('The draft changed. Look at the latest version.')
          : code === 'scope_changed'
            ? tr('Who can see it has changed, or you took too long. Please check again.')
            : code === 'document_unavailable'
              ? tr("Can't find the shared document. Check the trash of the library.")
              : code === 'source_unavailable'
                ? tr("Can't reach the original. Check where it is and your access.")
                : e instanceof RequestError && e.status === 400
                  ? tr('Check the title and text, and take out any login details.')
                  : failure(e)
      )
      refresh()
    } finally {
      setBusy(false)
      sending.current = false
    }
  }
  if (edit) {
    const name = edit.title ?? title
    const save = () =>
      submit(async () => {
        await client.request(
          url,
          updated('PUT', { revision: edit.revision, title: name.trim(), text: edit.text })
        )
        if (name.trim() !== title) rename(name.trim())
        refresh()
        close()
        notify(tr('Saved your private draft.'))
      })
    const valid = name.trim() && edit.text.trim() && !conflict && !busy
    return (
      <section
        className="d-view d-draft"
        aria-label={tr('Edit private draft')}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === 's') {
            e.preventDefault()
            if (valid) void save()
          }
        }}
      >
        <div className="d-row d-toolbar">
          <span className="d-grow">{tr('Only you')}</span>
          <button disabled={busy} onClick={close}>
            {tr('Cancel editing')}
          </button>
          <button disabled={!valid} onClick={save}>
            {busy ? tr('Saving…') : tr('Save draft')}
          </button>
        </div>
        {conflict ? (
          <div className="d-draft-note">
            <p role="alert">{tr('The draft was changed somewhere else. Your edits are still here.')}</p>
            <details>
              <summary>{tr('Compare with the latest')}</summary>
              <b>{title}</b>
              <pre>{text}</pre>
              <button
                disabled={busy}
                onClick={() => {
                  write({ ...edit, revision: card.revision, base: text })
                  setError('')
                }}
              >
                {tr('Continue my edits on the latest')}
              </button>
            </details>
          </div>
        ) : (
          error && (
            <p className="d-draft-note" role="alert">
              {error}
            </p>
          )
        )}
        <input
          aria-label={tr('Draft title')}
          placeholder={tr('Title')}
          maxLength={200}
          value={name}
          readOnly={busy}
          onChange={(e) => write({ ...edit, title: e.target.value })}
        />
        <textarea
          autoFocus
          aria-label={tr('Draft text')}
          placeholder={tr('Write in Markdown.')}
          maxLength={64000}
          value={edit.text}
          readOnly={busy}
          onChange={(e) => write({ ...edit, text: e.target.value })}
        />
      </section>
    )
  }
  if (scope && !shared.success) {
    return (
      <section
        className="d-view d-draft"
        aria-label={tr('Check who sees it')}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && !busy) {
            e.stopPropagation()
            close()
          }
        }}
      >
        <div className="d-row d-toolbar">
          <b className="d-grow">{tr('Check who sees it')}</b>
          <button autoFocus disabled={busy} onClick={close}>
            {tr('Cancel')}
          </button>
          <button
            disabled={busy || scope.revision !== card.revision}
            onClick={() =>
              submit(async () => {
                const { revision, expires, token } = scope
                await client.request(
                  url + '/share',
                  post({ revision, expires, token, confirm: 'workspace' })
                )
                refresh()
                close()
                notify(tr('Created a new shared document in the project.'))
              })
            }
          >
            {busy ? tr('Sharing…') : tr('Share as a new document')}
          </button>
        </div>
        <div className="d-draft-review" tabIndex={0}>
          {scope.revision !== card.revision && (
            <p role="alert">{tr('The draft changed. Cancel and check again.')}</p>
          )}
          <p>
            {rich(
              'The title and text below are copied into the project {project}. Everyone in the workspace {workspace}, guests included, can see it.',
              {
                project: <strong>{scope.project}</strong>,
                workspace: <strong>{scope.workspace}</strong>
              }
            )}
          </p>
          <p>{tr('Only you can see the private draft and the list of its sources.')}</p>
          <h2>{title}</h2>
          <pre>{text}</pre>
        </div>
      </section>
    )
  }
  return (
    <Report result={card} id={card.id} title={title} source={text}>
      <button
        ref={start}
        disabled={busy}
        onClick={() => {
          setError('')
          setScope(undefined)
          write({ revision: card.revision, base: text, text, title })
        }}
      >
        {tr('Edit draft')}
      </button>
      {shared.success ? (
        <a href={documentLink(workspace.id, card.projectId, shared.data, 'page')}>
          {tr('Open shared document')}
        </a>
      ) : (
        <button
          disabled={busy}
          onClick={() =>
            submit(async () => {
              setScope(await client.request<Scope>(url + '/scope', post({ revision: card.revision })))
            })
          }
        >
          {busy ? tr('Checking…') : tr('Share draft')}
        </button>
      )}
      {children}
      {error && <span role="alert">{error}</span>}
    </Report>
  )
}
