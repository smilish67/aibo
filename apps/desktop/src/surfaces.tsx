import { useEffect, useRef, useState } from 'react'
import { RequestError, post } from '@aibo/client'
import { WebLink } from '@aibo/work-ui'
import { Report } from './report'
import type { BoardCard, Tab } from '@aibo/protocol'
import {
  ArchiveRestore,
  ArrowRight,
  Download,
  ExternalLink,
  FileDiff,
  FileQuestion,
  Globe,
  Monitor,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2
} from 'lucide-react'
import { locale, tr } from '@aibo/words'
import {
  Dialog,
  Empty,
  Status,
  failure,
  string,
  updated,
  useEvents,
  useHost,
  useResource,
  webUrl
} from './shared'

type Surface = { tab: Tab; path: string; patch: (data: Partial<Tab>) => void }
type Device = { id: string; current: boolean; createdAt: string }
import { scopePath } from './areas'
export function Browser({
  areaId,
  tab,
  path,
  p,
  patch,
  drafts,
  wait
}: Surface & { areaId: string; p: string; wait: () => Promise<void>; drafts: Map<string, TabDraft> }) {
  const { notify, insert, run, writable } = useHost()
  const [address, set] = useState(() => drafts.get(tab.id)?.text ?? tab.url ?? '')
  useEffect(() => {
    if (address !== (tab.url ?? '')) drafts.set(tab.id, { text: address, base: tab.url ?? '' })
    return () => {
      drafts.delete(tab.id)
    }
  }, [drafts, address, tab.id, tab.url])
  const [version, refresh] = useState(0)
  const [manage, launch] = useState(false)
  const url = webUrl(tab.url)
  const vm = tab.kind === 'vm'
  const Icon = vm ? Monitor : Globe
  return (
    <section className="d-browser">
      <form
        className="d-row d-toolbar"
        onSubmit={(e) => {
          e.preventDefault()
          const value = address.trim()
          const next = webUrl(value.includes('://') ? value : 'https://' + value)
          if (!next) return notify(tr('Type an outside HTTP or HTTPS address without user details.'))
          set(next)
          patch({ title: new URL(next).hostname.slice(0, 200), url: next })
          refresh((n) => n + 1)
        }}
      >
        <Icon />
        <input
          aria-label={vm ? tr('Address of the remote VM') : tr('Web address')}
          placeholder={vm ? tr('Web console address of the remote VM') : tr('Type a web address')}
          value={address}
          onChange={(e) => set(e.target.value)}
          onFocus={(e) => e.target.select()}
          autoComplete="off"
          className="d-grow"
        />
        <button title={tr('Go')}>
          <ArrowRight />
        </button>
        {url && (
          <>
            <button type="button" onClick={() => refresh((v) => v + 1)} title={tr('Refresh')}>
              <RefreshCw />
            </button>
            {writable && (
              <button
                type="button"
                title={tr('Save to the board as a link card')}
                onClick={() =>
                  run(
                    () => insert(p, 'material', { title: tab.title, url, summary: url }),
                    tr('Saved the link to the board.')
                  )
                }
              >
                <Pin />
              </button>
            )}
            <WebLink href={url} title={tr('Open in another browser')} compact>
              <ExternalLink />
            </WebLink>
            {tab.anchorId && !vm && writable && (
              <button type="button" title={tr('Run browser worker')} onClick={() => launch(true)}>
                <Play />
                {tr('Worker')}
              </button>
            )}
          </>
        )}
      </form>
      {url ? (
        <iframe
          key={version}
          src={url}
          title={tab.title}
          referrerPolicy="no-referrer"
          sandbox="allow-forms allow-scripts"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
        />
      ) : (
        <div className="d-empty">
          <Icon />
          {vm
            ? tr("Type the address of the remote VM's web console.")
            : tr('Type an address to open a web page.')}
          <small>{tr("Sites that don't open here can be opened in another browser.")}</small>
        </div>
      )}
      {manage && (
        <Worker areaId={areaId} tab={tab} path={path} wait={wait} close={() => launch(false)} />
      )}
    </section>
  )
}
function Worker({
  areaId,
  path,
  tab,
  close,
  wait
}: Pick<Surface, 'tab' | 'path'> & { areaId: string; close: () => void; wait: () => Promise<void> }) {
  const { client, run, notify } = useHost()
  const devices = useResource<Device[]>(path + '/devices')
  const [deviceId, select] = useState(''),
    [busy, lock] = useState(false)
  return (
    <Dialog title={tr('Browser worker')} close={close}>
      <div className="d-stack">
        <p>{tab.url}</p>
        {!devices.data ? (
          <Status {...devices} />
        ) : (
          <>
            <label>
              {tr('Device for the second login step')}
              <select value={deviceId} onChange={(e) => select(e.target.value)}>
                <option value="">{tr('This device')}</option>
                {devices.data
                  .filter((d) => !d.current)
                  .map((d) => (
                    <option value={d.id} key={d.id}>
                      {tr('{value} login · {id}', {
                        value: new Date(d.createdAt).toLocaleString(locale(), {
                          dateStyle: 'medium',
                          timeStyle: 'short'
                        }),
                        id: d.id.slice(-6)
                      })}
                    </option>
                  ))}
              </select>
            </label>
            <button
              className="d-primary"
              disabled={busy}
              onClick={() => {
                lock(true)
                run(async () => {
                  try {
                    await wait()
                    const result = await client.request<{ challengeId?: string; title: string }>(
                      scopePath(path + '/anchors/' + tab.anchorId + '/browser', areaId),
                      post({ tabId: tab.id, deviceId: deviceId || undefined })
                    )
                    notify(
                      result.challengeId
                        ? tr('Look for the login request on the chosen device.')
                        : tr('Worker runs · {title}', { title: result.title })
                    )
                    close()
                  } finally {
                    lock(false)
                  }
                })
              }}
            >
              {tr('Run at this address')}
            </button>
          </>
        )}
      </div>
    </Dialog>
  )
}

// Bound the matrix on large files, retaining unchanged context at both ends.
export function changes(before: string, after: string) {
  if (before === after) return tr('Nothing has changed.')
  const a = before.split('\n'),
    b = after.split('\n')
  let first = 0,
    m = a.length,
    n = b.length
  while (first < m && first < n && a[first] === b[first]) first++
  while (m > first && n > first && a[m - 1] === b[n - 1]) {
    m--
    n--
  }
  const out = a.slice(Math.max(first - 3, 0), first).map((s) => '  ' + s)
  const h = m - first,
    w = n - first
  if ((h + 1) * (w + 1) > 300000 || !h || !w) {
    for (let i = first; i < m; i++) out.push('- ' + a[i])
    for (let j = first; j < n; j++) out.push('+ ' + b[j])
  } else {
    const matrix = Array.from({ length: h + 1 }, () => new Uint32Array(w + 1))
    for (let i = h - 1; i >= 0; i--)
      for (let j = w - 1; j >= 0; j--)
        matrix[i][j] =
          a[first + i] === b[first + j]
            ? 1 + matrix[i + 1][j + 1]
            : Math.max(matrix[i + 1][j], matrix[i][j + 1])
    let i = 0,
      j = 0
    while (i < h || j < w) {
      if (i < h && j < w && a[first + i] === b[first + j]) {
        out.push('  ' + a[first + i++])
        j++
      } else if (i < h && (j === w || matrix[i + 1][j] >= matrix[i][j + 1]))
        out.push('- ' + a[first + i++])
      else out.push('+ ' + b[first + j++])
    }
  }
  return out.concat(a.slice(m, m + 3).map((s) => '  ' + s)).join('\n')
}
/** What a tab says once its thing was taken off the canvas, here or by somebody else. */
function Gone({
  tab,
  path,
  refresh,
  close
}: Pick<Surface, 'tab' | 'path'> & { refresh: () => void; close: () => void }) {
  const { client, run, writable } = useHost()
  const url = path + '/board/trash'
  const trash = useResource<{ id: string; revision: number }[]>(url, ['board:changed'])
  const thrown = trash.data?.find(({ id }) => id === tab.resourceId)
  if (!trash.data && !trash.error) return <Status {...trash} />
  return (
    <Empty
      sign={thrown ? <Trash2 /> : <FileQuestion />}
      title={thrown ? tr('It is in the trash.') : tr("It isn't there, or you may not see it.")}
    >
      <div>
        {thrown && writable && (
          <button
            onClick={() =>
              run(async () => {
                const { id, revision } = thrown
                try {
                  await client.request(url, post({ items: [{ id, revision }], restore: true }))
                } finally {
                  refresh()
                }
              }, tr('Restored.'))
            }
          >
            <ArchiveRestore />
            {tr('Restore')}
          </button>
        )}
        <button onClick={close}>{tr('Close tab')}</button>
      </div>
    </Empty>
  )
}

export type TabDraft = { text: string; base: string; revision?: number; sessions?: Map<string, string> }
export function Viewer({
  tab,
  path,
  patch,
  board,
  close,
  drafts
}: Surface & {
  board: ReturnType<typeof useResource<BoardCard[]>>
  close: () => void
  drafts: Map<string, TabDraft>
}) {
  const card = board.data?.find(({ id }) => id === tab.resourceId)
  const refresh = board.reload
  const { client, run, writable } = useHost()
  const report = card?.cardType === 'artifact' && card.payload.artifactType === 'document'
  const attachment = report ? '' : string(card?.payload.attachmentId)
  const url = attachment ? path + '/files/' + encodeURIComponent(attachment) : undefined
  const [media, set] = useState<{
    src?: string
    kind: 'image' | 'video' | 'audio' | 'text' | 'binary'
    text?: string
    markdown?: boolean
  }>()
  const [failed, fail] = useState(false)
  const [original, compare] = useState<{ name: string; text: string }>()
  const baseline = useRef<HTMLInputElement>(null)
  const [retry, load] = useState(0)
  const [edit, write] = useState<TabDraft | undefined>(() => drafts.get(tab.id))
  const [readMode, setReadMode] = useState<boolean>()
  useEffect(() => {
    if (edit) drafts.set(tab.id, edit)
    return () => {
      drafts.delete(tab.id)
    }
  }, [edit, drafts, tab.id])
  useEffect(() => {
    set(undefined)
    fail(false)
    if (!url) return
    let dead = false,
      object = ''
    const abort = new AbortController()
    const preview = async () => {
      const response = await fetch(url, {
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: abort.signal
      })
      if (!response.ok) throw Error()
      const blob = await response.blob()
      if (dead) return
      const mime = blob.type.split(';')[0]
      const kind = /^image\/(png|jpeg|gif|webp|avif)$/.test(mime)
        ? 'image'
        : /^audio\//.test(mime)
          ? 'audio'
          : /^video\//.test(mime)
            ? 'video'
            : undefined
      if (kind) {
        object = URL.createObjectURL(blob)
        set({ src: object, kind })
        return
      }
      if (
        blob.size <= 1500000 &&
        (/^(text\/|application\/(json|xml))/.test(mime) ||
          /\.(md|markdown|txt|csv|srt|vtt|json|tsx?|jsx?|css|py|html)$/i.test(tab.title))
      ) {
        const text = await blob.text()
        if (!dead) set({ kind: 'text', text, markdown: mime === 'text/markdown' })
      } else set({ kind: 'binary' })
    }
    void preview().catch(() => {
      if (!dead) fail(true)
    })
    return () => {
      dead = true
      abort.abort()
      if (object) URL.revokeObjectURL(object)
    }
  }, [url, retry])
  if (!card) return board.data ? <Gone {...{ tab, path, refresh, close }} /> : <Status {...board} />
  const d = card.payload
  const saved = report
    ? string(d.text)
    : (media?.text ??
      (d.manifest ? JSON.stringify(d.manifest, null, 2) : string(d.text) || string(d.summary)))
  const body = edit?.text ?? saved
  const before =
    original?.text ?? edit?.base ?? (typeof d.previousText === 'string' ? d.previousText : saved)
  const editable = writable && !url && card.cardType === 'material'
  const textMaterial =
    card.cardType === 'material' &&
    !d.manifest &&
    (url ? media?.kind === 'text' : typeof d.text === 'string')
  const markdownFile =
    media?.markdown ||
    /\.(md|markdown)$/i.test(tab.title) ||
    d.format === 'markdown' ||
    d.mimeType === 'text/markdown'
  // Keep ordinary notes in their editor. Preview the current draft without saving it.
  const markdown =
    textMaterial &&
    (markdownFile ||
      (!url && /^ {0,3}(?:#{1,6}\s|[-*+]\s|\d+\.\s|>\s|`{3}|~{3}|\|.+\|)|\*\*|\]\(/m.test(body)))
  const showReport = report || (markdown && (!editable || (readMode ?? (markdownFile && !edit))))
  const changesButton = (!url || media?.kind === 'text') && (
    <button aria-pressed={!!tab.viewChanges} onClick={() => patch({ viewChanges: !tab.viewChanges })}>
      <FileDiff />
      {tr('See changes')}
    </button>
  )
  if (!tab.viewChanges && showReport) {
    return (
      <Report
        result={report ? card : undefined}
        id={card.id}
        title={tab.title}
        source={body}
        download={url}
      >
        {editable && <button onClick={() => setReadMode(false)}>{tr('Edit')}</button>}
        {changesButton}
      </Report>
    )
  }
  return (
    <section className="d-view">
      <div className="d-row d-toolbar">
        <b className="d-truncate">{tab.title}</b>
        <span className="d-end" />
        {url && (
          <a download={tab.title} href={url}>
            <Download />
            {tr('Download')}
          </a>
        )}
        {editable && !tab.viewChanges && markdown && (
          <button onClick={() => setReadMode(true)}>{tr('Preview')}</button>
        )}
        {changesButton}
        {editable && (
          <button
            disabled={!edit}
            onClick={() =>
              run(async () => {
                if (!edit) return
                try {
                  await client.request(
                    path + '/board/' + card.id,
                    updated('PUT', {
                      ...card,
                      revision: edit.revision,
                      payload: { ...d, previousText: edit.base, text: body, summary: body.slice(0, 360) }
                    })
                  )
                  write(undefined)
                } finally {
                  refresh()
                }
              }, tr('Note saved.'))
            }
          >
            <Save />
            {tr('Save')}
          </button>
        )}
      </div>
      {tab.viewChanges && (!url || media?.kind === 'text') && (
        <div className="d-row d-toolbar">
          <input
            type="file"
            hidden
            ref={baseline}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file)
                run(async () => {
                  if (file.size > 1500000) throw new RequestError(413, 'too_large')
                  compare({ name: file.name, text: await file.text() })
                })
            }}
          />
          <small>
            {original?.name ??
              (edit
                ? tr('Saved text')
                : typeof d.previousText === 'string'
                  ? tr('Earlier version')
                  : tr('Current file'))}
          </small>
          <button className="d-end" onClick={() => baseline.current?.click()}>
            {tr('Choose what to compare with')}
          </button>
          {original && <button onClick={() => compare(undefined)}>{tr('Remove the original')}</button>}
        </div>
      )}
      {edit && edit.revision !== card.revision && (
        <button className="d-warning" onClick={() => write(undefined)}>
          {tr('There are other changes · drop mine and see the latest')}
        </button>
      )}
      {url && !media ? (
        <Status error={failed} reload={() => load((v) => v + 1)} />
      ) : media?.kind === 'image' ? (
        <img src={media.src} alt={tab.title} />
      ) : media?.kind === 'audio' ? (
        <audio src={media.src} controls />
      ) : media?.kind === 'video' ? (
        <video src={media.src} controls />
      ) : media?.kind === 'binary' ? (
        <div className="d-empty">{tr('Download this file to look at it.')}</div>
      ) : tab.viewChanges ? (
        <ChangeView before={before} after={body} />
      ) : editable ? (
        <textarea
          value={body}
          aria-label={tr('Edit note')}
          maxLength={32768}
          onChange={(e) =>
            write({
              text: e.target.value,
              base: edit?.base ?? saved,
              revision: edit?.revision ?? card.revision
            })
          }
        />
      ) : (
        <pre>{body}</pre>
      )}
    </section>
  )
}

function ChangeView({ before, after }: { before: string; after: string }) {
  const summary = changes(before, after)
  const lines = summary.split('\n')
  if (lines.length > 2500) return <pre>{summary}</pre>
  return (
    <pre className="d-changes">
      {lines.map((line, i) => (
        <span
          key={i}
          className={line.startsWith('+ ') ? 'added' : line.startsWith('- ') ? 'removed' : ''}
        >
          {line + '\n'}
        </span>
      ))}
    </pre>
  )
}
type Session = { id: string; title: string }
type Command = { text: string; enter?: boolean } | { key: 'ctrlC' | 'tab' | 'arrowUp' | 'arrowDown' }
export function Terminal({
  path,
  tab,
  patch,
  active,
  drafts
}: Surface & { active: boolean; drafts: Map<string, TabDraft> }) {
  const { client, run, go, writable, notify } = useHost()
  const base = path + '/terminal/sessions'
  const list = useResource<Session[]>(base)
  const id = tab.resourceId
  const [output, set] = useState(''),
    [error, fail] = useState(''),
    [version, retry] = useState(0)
  const pending = useRef(new Map<string, { url: string; body: Command }>())
  useEffect(() => () => pending.current.clear(), [])
  const display = useRef<HTMLPreElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const cursor = useRef<string | undefined>(undefined)
  // A terminal tab can switch between independent sessions. Unsent input
  // survives switching and an Undo, but never leaves this in-memory view.
  const commands = useRef(drafts.get(tab.id)?.sessions ?? new Map<string, string>())
  function remember(session: string, value: string) {
    if (value) commands.current.set(session, value)
    else commands.current.delete(session)
    if (commands.current.size) drafts.set(tab.id, { text: '', base: '', sessions: commands.current })
    else drafts.delete(tab.id)
  }
  useEffect(
    () => () => {
      drafts.delete(tab.id)
    },
    [drafts, tab.id]
  )
  const url = base + '/' + encodeURIComponent(id || '')
  useEffect(() => {
    set('')
    cursor.current = undefined
    fail('')
  }, [id])
  useEffect(() => {
    if (!id || !active) return
    const abort = new AbortController()
    let timer: number
    async function read() {
      try {
        const data = await client.request<{ text: string; cursor: string; reset?: boolean }>(
          url + (cursor.current === undefined ? '' : '?cursor=' + encodeURIComponent(cursor.current)),
          { signal: abort.signal }
        )
        if (abort.signal.aborted) return
        cursor.current = data.cursor
        set((prev) => ((data.reset ? '' : prev) + data.text).slice(-250000))
        fail('')
        timer = window.setTimeout(read, 700)
      } catch (e) {
        if (!abort.signal.aborted) fail(failure(e))
      }
    }
    void read()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [active, id, version])
  useEffect(() => {
    if (display.current) display.current.scrollTop = display.current.scrollHeight
  }, [output])
  function choose(s: Session) {
    patch({ resourceId: s.id, title: s.title.slice(0, 200) })
  }
  useEvents((e) => {
    if (e.type !== 'auth:resolved') return
    const action = pending.current.get(e.id)
    if (!action) return
    pending.current.delete(e.id)
    run(() => client.request(action.url, post({ ...action.body, approvalId: e.id })))
  })
  function send(body: Command) {
    if (!id || !writable) return
    const endpoint = url + '/input'
    run(async () => {
      try {
        await client.request(endpoint, post(body))
      } catch (e) {
        if (
          e instanceof RequestError &&
          e.status === 409 &&
          e.code === 'approval_required' &&
          typeof e.details.approvalId === 'string'
        ) {
          const approvalId = e.details.approvalId
          pending.current.set(approvalId, { url: endpoint, body })
          window.setTimeout(() => pending.current.delete(approvalId), 900000)
          notify(tr('Commands run only after you approve them.'))
          go('inbox')
        } else throw e
      }
    })
  }
  return (
    <section className="d-terminal">
      <div className="d-toolbar d-row">
        <select
          aria-label={tr('Terminal session')}
          value={id || ''}
          onChange={(e) => {
            const s = list.data?.find((r) => r.id === e.target.value)
            if (s) choose(s)
          }}
        >
          <option disabled value="">
            {tr('Choose a session')}
          </option>
          {list.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <button
          title={tr('Refresh sessions')}
          onClick={() => {
            list.reload()
            retry((n) => n + 1)
          }}
        >
          <RefreshCw />
        </button>
        {writable && (
          <button
            onClick={() =>
              run(async () => {
                const s = await client.request<Session>(base, post())
                list.reload()
                choose(s)
              })
            }
          >
            <Plus />
            {tr('Open terminal')}
          </button>
        )}
      </div>
      {!list.data && list.error instanceof RequestError && list.error.status === 503 ? (
        <div className="d-empty">
          {tr('Pair an Orca device on the server and load the sessions again.')}
          <button onClick={list.reload}>{tr('Reconnect')}</button>
        </div>
      ) : !list.data ? (
        <Status {...list} />
      ) : !id ? (
        <div className="d-empty">{tr('Choose a session to connect to, or make a new one.')}</div>
      ) : (
        <>
          {error && (
            <button className="d-warning" onClick={() => retry((n) => n + 1)}>
              {tr('{error} Reconnect', { error })}
            </button>
          )}
          <pre ref={display}>{output}</pre>
          {writable && (
            <form
              className="d-row"
              onSubmit={(e) => {
                e.preventDefault()
                send({ text: input.current!.value, enter: true })
                input.current!.value = ''
                remember(id, '')
              }}
            >
              <input
                className="d-grow"
                ref={input}
                autoComplete="off"
                spellCheck={false}
                aria-label={tr('Type a command')}
                key={id}
                defaultValue={commands.current.get(id) ?? ''}
                onChange={(e) => remember(id, e.target.value)}
                disabled={!!error}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  const key =
                    e.ctrlKey && e.key === 'c'
                      ? 'ctrlC'
                      : e.key === 'ArrowUp'
                        ? 'arrowUp'
                        : e.key === 'ArrowDown'
                          ? 'arrowDown'
                          : e.key === 'Tab' && !e.shiftKey
                            ? 'tab'
                            : null
                  if (key) {
                    e.preventDefault()
                    send({ key })
                  }
                }}
              />
              <button disabled={!!error}>{tr('Send§code')}</button>
            </form>
          )}
        </>
      )}
    </section>
  )
}
