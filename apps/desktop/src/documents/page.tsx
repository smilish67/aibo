// AFFiNE, toeverything contributors (MIT), 2026-12-18 adaptation of the title
// split / focus and mode commands. The host owns the title, access and revisions.
// https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/blocksuite/affine/fragments/doc-title/src/doc-title.ts#L89-L132
// https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/blocksuite/block-suite-mode-switch/index.tsx#L71-L92
// Page-only share options from AFFiNE (MIT), adapted for the Aibo host.
// https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/components/page-list/operation-menu-items/export.tsx#L78-L156
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { Along, post } from '@aibo/client'
import {
  ArchiveRestore,
  ArrowLeft,
  Check,
  ChevronLeft,
  Clipboard,
  Copy,
  Download,
  Ellipsis,
  FileCode,
  FileText,
  History,
  House,
  ImageDown,
  Printer,
  LayoutTemplate,
  Link2,
  Network,
  Save,
  Share,
  Sparkles,
  Star,
  Trash2,
  X
} from 'lucide-react'
import type { DocumentMode } from '@aibo/canvas-bridge'
import { told, tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { updated, useHost, useResource, Status } from '../shared'
import { useEditor, type Binding } from './use-editor'
import { replaceLink } from '../links'
import { Backlinks } from './backlinks'
import { CardPicker } from './card-picker'
import { type Version } from './sync'
import { date, type PreferenceActions } from './preferences'
import { documentLink, exportDocument, type Format } from './files'
import { deliverPage } from './print'
import type { CreateOptions } from './workspace'

type Props = Binding & {
  tools: ReactNode
  title: (name?: string) => void
  back: () => void
  create: (input: CreateOptions) => void
  dismiss: () => void
  restore: (id: string, revision: number) => void
  archive: (item: { id: string; revision: number; title: string }) => void
  changing: boolean
  rememberMode: (mode: DocumentMode) => void
  reload: () => void
  preferences: PreferenceActions
  home?: string
  chooseHome: (id?: string) => void
}
const labels = {
  ready: tr('Saved'),
  saving: tr('Saving…'),
  pending: tr('Editing'),
  archived: tr('Trash'),
  conflict: tr('Check the title'),
  revoked: tr("You can't open it"),
  error: tr('Check that it saved')
}
const panes = {
  history: tr('Version history'),
  links: tr('Linked documents'),
  more: tr('Document menu'),
  share: tr('Share and export'),
  clipboard: tr('Copy text')
}
type Pane = keyof typeof panes
export function Page(props: Props) {
  const {
    active,
    current,
    path,
    p,
    choices,
    options: { id },
    preferences: { star, settings, change },
    tools,
    create,
    open,
    reload
  } = props
  const { engine, root, state, error, readOnly, restart, switchTo, mode, primary, prefer } =
    useEditor(props)
  const { run, client, writable, notify, workspace, chooseRefs } = useHost()
  const [pane, toggle] = useState<Pane>()
  const [fallback, copyManually] = useState('')
  const [copying, setCopying] = useState<'link' | 'markdown'>()
  const [busy, work] = useState(false)
  const [rendering, render] = useState(false)
  const title = useRef<HTMLInputElement>(null)
  const initial = useRef(false)
  const popup = useRef<HTMLElement>(null)
  const popupId = useId()
  const source = useRef<HTMLButtonElement>(null)
  const details = path + '/documents/' + id
  const versions = useResource<Version[]>(pane === 'history' ? details + '/versions' : undefined)
  const starred = settings.starred.includes(id)
  const isHome = props.home === id
  const archived = state?.phase === 'archived'
  const revoked = state?.phase === 'revoked'
  const display = state?.title || tr('Untitled')
  const canWrite = !readOnly && !archived && !revoked
  useLayoutEffect(() => props.rememberMode(mode), [mode])
  const links =
    state?.references.map((id) => choices.find((item) => item.id === id)).filter(Boolean) ?? []
  const isTemplate = state?.template
  function trigger(which: Pane) {
    const expanded = pane === which || (which === 'share' && pane === 'clipboard')
    return {
      'data-page-action': which,
      'aria-expanded': expanded,
      'aria-controls': expanded ? popupId : undefined,
      onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
        source.current = e.currentTarget
        toggle(expanded ? undefined : which)
      }
    }
  }
  function dismiss() {
    toggle(undefined)
    if (source.current?.isConnected && !source.current.closest('[hidden]'))
      source.current.focus({ preventScroll: true })
  }
  const goBack = () => {
    toggle(undefined)
    props.back()
  }
  useEffect(() => {
    if (!active || !engine || revoked) return
    replaceLink(workspace.id, { kind: 'document', id, projectId: p, mode })
    return () => {
      if (new URLSearchParams(location.search).get('document') === id) replaceLink()
    }
  }, [active, engine, revoked, mode, id, p, workspace.id])
  useEffect(() => {
    if (!active) {
      toggle(undefined)
      return
    }
    props.title(display)
    if (engine && props.options.focus && !initial.current && mode === 'page' && !readOnly) {
      initial.current = true
      title.current?.focus()
      title.current?.select()
    }
  }, [display, active, engine, readOnly, mode])
  useLayoutEffect(() => {
    const menu = popup.current
    if (!pane || !active || !menu) return
    const first =
      menu.querySelector<HTMLElement>(':scope > button:not(:disabled), textarea') ??
      menu.querySelector<HTMLElement>('button:not(:disabled)')
    first?.focus({ preventScroll: true })
    menu.scrollTop = 0
    const close = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        event.preventDefault()
        dismiss()
        return
      }
      if (
        !(event.target instanceof HTMLElement) ||
        !menu.contains(event.target) ||
        event.target.closest('textarea, input, select') ||
        !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
      )
        return
      const choices = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      if (!choices.length) return
      const index = choices.findIndex((v) => v === event.target)
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? choices.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
      event.preventDefault()
      event.stopPropagation()
      choices[next].focus()
    }
    const away = (event: PointerEvent | FocusEvent) => {
      if (
        event.target instanceof Element &&
        (menu.contains(event.target) || event.target.closest('[data-page-action]'))
      )
        return
      toggle(undefined)
    }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('focusin', away, true)
    window.addEventListener('keydown', close, true)
    return () => {
      window.removeEventListener('keydown', close, true)
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('focusin', away, true)
    }
  }, [pane, active])
  function titleKey(e: KeyboardEvent<HTMLInputElement>) {
    if (
      !canWrite ||
      e.nativeEvent.isComposing ||
      e.keyCode === 229 ||
      !engine?.focusStart ||
      !current.current
    )
      return
    if (e.key !== 'Enter' && e.key !== 'ArrowDown') return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'ArrowDown') {
      // There may already be a selection in the first paragraph. In that case
      // BlockSuite has no range change to focus the editing host for us.
      root.current?.querySelector<HTMLElement>('affine-page-root')?.focus({ preventScroll: true })
      void engine.focusStart()
      return
    }
    const { selectionStart, selectionEnd, value } = e.currentTarget
    const split = selectionStart ?? value.length
    const right = value.slice(selectionEnd ?? split)
    const sync = current.current
    sync.rename(value.slice(0, split))
    run(async () => {
      try {
        await engine.focusStart!(right)
      } catch (e) {
        sync.rename(value)
        throw e
      }
    })
  }
  function mutate(data: { mode?: DocumentMode; template?: boolean }) {
    if (!canWrite || busy) return
    const sync = current.current
    if (!sync) return
    toggle(undefined)
    work(true)
    run(async () => {
      try {
        if (!(await sync.flush())) return
        await client.request(details, updated('PUT', { revision: sync.revision, ...data }))
        if (data.mode) prefer(data.mode)
        if (data.template === false && settings.template === id) change({ template: undefined })
        await sync.pull()
        if (data.template !== undefined)
          notify(
            data.template
              ? tr('You can pick this template when you create a document.')
              : tr('No longer a template.')
          )
        if (data.mode) notify(tr('Changed the default view.'))
      } finally {
        work(false)
        reload()
      }
    })
  }
  function checkpoint() {
    const sync = current.current
    if (!sync || busy || !canWrite) return
    work(true)
    run(async () => {
      try {
        if (!(await sync.flush())) return
        await client.request(details + '/versions', post({ revision: sync.revision }))
        versions.reload()
        notify(tr('Recorded this version.'))
      } finally {
        work(false)
      }
    })
  }
  function download(format: Format) {
    if (!engine || !state) return
    toggle(undefined)
    run(() => exportDocument(engine, display, mode, format))
  }
  async function output(action: 'png' | 'print') {
    if (mode !== 'page' || !root.current || rendering) return
    render(true)
    toggle(undefined)
    try {
      await deliverPage(root.current, display, action)
    } catch (e) {
      notify(
        told(e)
          ? e.message
          : tr("Couldn't export the document. Try again once its attachments have opened.")
      )
    } finally {
      render(false)
    }
  }
  async function copy(link: boolean) {
    if (!engine || copying) return
    const origin = popup.current
    setCopying(link ? 'link' : 'markdown')
    try {
      const value = link ? documentLink(workspace.id, p, id, mode) : await engine.markdown!()
      if (origin !== popup.current || !origin?.isConnected) return
      try {
        await navigator.clipboard.writeText(value)
      } catch {
        if (origin === popup.current) {
          copyManually(value)
          toggle('clipboard')
        }
        return
      }
      if (origin === popup.current) dismiss()
      notify(link ? tr('Copied the link to the document.') : tr('Copied as Markdown.'))
    } finally {
      setCopying(undefined)
    }
  }
  const titleField = (
    <input
      className="dp-heading"
      ref={title}
      maxLength={255}
      value={state?.title ?? ''}
      placeholder={tr('Untitled')}
      aria-label={tr('Document title')}
      readOnly={!canWrite}
      onKeyDown={titleKey}
      onChange={(e) => current.current?.rename(e.target.value)}
      onBlur={() => void current.current?.flush()}
    />
  )
  const phase = state?.phase
  return (
    <section
      className="dp-page"
      inert={props.changing}
      data-mode={mode}
      data-saved={state?.phase === 'ready' || undefined}
      aria-label={tr('Document editor')}
    >
      <header className="dp-header">
        <button aria-label={tr('Back to the board')} title={tr('Back to the board')} onClick={goBack}>
          <ArrowLeft />
          <span>{tr('Material§back')}</span>
        </button>
        {isHome && !archived && !revoked && (
          <span className="dp-home" title={tr('Project home')}>
            <House aria-label={tr('Project home')} />
          </span>
        )}
        {tools}
        <span className="dp-space" />
        {!!engine && !revoked && !archived && (
          <div className="dp-mode" role="group" aria-label={tr('Document view')}>
            <button
              aria-label={tr('Page view')}
              title={tr('Page view · Alt+S')}
              aria-pressed={mode === 'page'}
              onClick={() => void switchTo('page')}
            >
              <FileText />
              <span>{tr('Page')}</span>
            </button>
            <button
              aria-label={tr('Canvas view')}
              title={tr('Canvas view · Alt+S')}
              aria-pressed={mode === 'edgeless'}
              onClick={() => void switchTo('edgeless')}
            >
              <Network />
              <span>{tr('Canvas')}</span>
            </button>
          </div>
        )}
        <span className="dp-space" />
        {state && !revoked && (
          <>
            <small
              className="dp-saved"
              role="status"
              aria-live="polite"
              data-phase={phase}
              title={tr('Version {revision} · {date}', {
                revision: state.revision,
                date: date(state.updatedAt)
              })}
            >
              {readOnly && !archived ? tr('Read only') : labels[state.phase]}
            </small>
            {!archived && (
              <button
                className="dp-favorite"
                title={starred ? tr('Remove from favourites') : tr('Add to favourites')}
                aria-pressed={starred}
                onClick={() => star(id)}
              >
                <Star fill={starred ? 'currentColor' : 'none'} />
              </button>
            )}
            <button {...trigger('share')} title={panes.share} aria-label={panes.share}>
              <Share />
            </button>
            <button {...trigger('more')} title={panes.more} aria-label={panes.more}>
              <Ellipsis />
            </button>
          </>
        )}
      </header>
      {!engine && <Status error={error} reload={restart} />}
      {revoked && (
        <div className="d-empty" role="alert">
          {tr("You aren't allowed to see this document.")}
          <button onClick={props.dismiss}>{tr('Back to the board')}</button>
        </div>
      )}
      {state && engine && !revoked && (
        <>
          {archived && (
            <div className="dp-notice" role="status">
              {rich('This document is in the trash.{note}', {
                note: writable && (
                  <button onClick={() => props.restore(id, state.revision)}>
                    <ArchiveRestore />
                    {tr('Restore')}
                  </button>
                )
              })}
            </div>
          )}
          {phase === 'conflict' && (
            <div className="dp-notice" role="alert">
              <span>{tr('The title was changed somewhere else too. The text is merged.')}</span>
              <button onClick={() => current.current?.chooseTitle(true)}>{tr('Keep my title')}</button>
              <button onClick={() => current.current?.chooseTitle(false)}>
                {tr('Use “{note}”', { note: state.otherTitle || tr('Untitled') })}
              </button>
            </div>
          )}
          {state.message && (
            <div className="dp-notice" role="alert">
              <span>{state.message}</span>
              {phase === 'error' && (
                <button onClick={() => void current.current?.pull()}>{tr('Try again')}</button>
              )}
            </div>
          )}
          <div className="dp-title">
            <div className="dp-line">
              {titleField}
              <Along id={id} project={p} />
            </div>
            <div className="dp-info">
              {isTemplate && (
                <small>
                  <LayoutTemplate />
                  {tr('Template')}
                </small>
              )}
              <button {...trigger('links')} title={panes.links}>
                <Link2 />
                {state.backlinks.length
                  ? tr('{count} {count/document links/documents link} here', {
                      count: state.backlinks.length
                    })
                  : panes.links}
              </button>
              <button {...trigger('history')} title={panes.history}>
                <History />
                {date(state.updatedAt)}
              </button>
              {writable && !archived && (
                <button
                  title={tr('Ask Aibo about this document')}
                  aria-label={tr('Ask Aibo about this document')}
                  onClick={() => {
                    chooseRefs(p, [{ id, title: display }])
                    document.querySelector<HTMLTextAreaElement>('.d-assistant textarea')?.focus()
                  }}
                >
                  <Sparkles />
                  {tr('Ask Aibo')}
                </button>
              )}
            </div>
          </div>
        </>
      )}
      <div
        className="dp-content"
        ref={root}
        hidden={!engine || revoked}
        inert={!!engine && archived && !readOnly}
      />
      {pane && engine && state && !revoked && (
        <aside
          key={pane}
          id={popupId}
          ref={popup}
          aria-label={panes[pane]}
          className={'dp-menu dp-pop dp-' + pane}
        >
          <div className="d-row">
            {(pane === 'history' || pane === 'links') && (
              <button aria-label={tr('To the document menu')} onClick={() => toggle('more')}>
                <ChevronLeft />
              </button>
            )}
            <strong>{panes[pane]}</strong>
            <button className="d-end" aria-label={tr('Close menu')} onClick={dismiss}>
              <X />
            </button>
          </div>
          {pane === 'more' && (
            <>
              <button onClick={() => toggle('links')}>
                <Link2 />
                {tr('Linked documents')}
              </button>
              <button onClick={() => toggle('history')}>
                <History />
                {tr('Version history')}
              </button>
              {(!archived || isHome) && (
                <button
                  onClick={() => {
                    dismiss()
                    props.chooseHome(isHome ? undefined : id)
                  }}
                >
                  <House />
                  {isHome ? tr('No longer the project home') : tr('Make it the project home')}
                </button>
              )}
              {writable && (
                <button
                  onClick={() => {
                    toggle(undefined)
                    create({ fromId: id })
                  }}
                >
                  <Copy />
                  {tr('Make a copy')}
                </button>
              )}
              {canWrite && (
                <>
                  <hr />
                  <button disabled={busy} onClick={() => mutate({ template: !isTemplate })}>
                    <LayoutTemplate />
                    {isTemplate ? tr('Stop using as a template') : tr('Use as a template')}
                  </button>
                  <button disabled={busy || primary === mode} onClick={() => mutate({ mode })}>
                    {primary === mode ? <Check /> : <Save />}
                    {mode === 'page'
                      ? tr('Open as a page by default')
                      : tr('Open as a canvas by default')}
                  </button>
                  <hr />
                  <button
                    disabled={busy}
                    className="d-warning"
                    onClick={() => {
                      toggle(undefined)
                      props.archive({ id, revision: state.revision, title: display })
                    }}
                  >
                    <Trash2 />
                    {tr('Move to trash')}
                  </button>
                </>
              )}
            </>
          )}
          {pane === 'share' && (
            <>
              <small>{tr('Only members of the project can open the link.')}</small>
              <button disabled={!!copying} onClick={() => run(() => copy(true))}>
                <Link2 />
                {copying === 'link' ? tr('Copying the link…') : tr('Copy link to the document')}
              </button>
              {engine.markdown && (
                <button disabled={!!copying} onClick={() => run(() => copy(false))}>
                  <Clipboard />
                  {copying === 'markdown' ? tr('Copying Markdown…') : tr('Copy as Markdown')}
                </button>
              )}
              <hr />
              {engine.exportFile && (
                <>
                  <button onClick={() => download('markdown')}>
                    <FileText />
                    {tr('Download Markdown')}
                  </button>
                  <button onClick={() => download('html')}>
                    <FileCode />
                    {tr('Download HTML')}
                  </button>
                </>
              )}
              <button
                onClick={() => download('snapshot')}
                title={tr('Attached files stay in the project.')}
              >
                <Download />
                {tr('Download a snapshot')}
              </button>
              {mode === 'page' && (
                <>
                  <button disabled={rendering} onClick={() => void output('png')}>
                    <ImageDown />
                    {tr('Download PNG')}
                  </button>
                  <hr />
                  <button disabled={rendering} onClick={() => void output('print')}>
                    <Printer />
                    {tr('Print')}
                  </button>
                </>
              )}
            </>
          )}
          {pane === 'clipboard' && (
            <>
              <small>{tr("Can't use the clipboard. Copy the selected text yourself.")}</small>
              <textarea
                aria-label={tr('Text to copy')}
                readOnly
                autoFocus
                value={fallback}
                rows={6}
                onFocus={(e) => e.target.select()}
              />
            </>
          )}
          {pane === 'history' && (
            <>
              {canWrite && (
                <button disabled={busy} onClick={checkpoint}>
                  <Save />
                  {tr('Record this version')}
                </button>
              )}
              {!versions.data ? (
                <Status {...versions} />
              ) : !versions.data.length ? (
                <small>{tr('No earlier versions.')}</small>
              ) : (
                versions.data.map((v) => (
                  <div className="dp-version" key={v.revision}>
                    <strong>{v.title || tr('Untitled')}</strong>
                    <small>
                      {tr('{date} · {author} · version {revision}', {
                        date: date(v.updatedAt),
                        author: v.author,
                        revision: v.revision
                      })}
                    </small>
                    <p>{v.excerpt}</p>
                    {writable && (
                      <button
                        onClick={() => {
                          toggle(undefined)
                          create({ fromId: id, fromRevision: v.revision })
                        }}
                      >
                        <Copy />
                        {tr('Open this version as a copy')}
                      </button>
                    )}
                  </div>
                ))
              )}
            </>
          )}
          {pane === 'links' && (
            <>
              {canWrite && mode === 'page' && engine.insertDocumentCard && (
                <CardPicker
                  items={choices.filter((choice) => choice.id !== id)}
                  insert={(target) => {
                    toggle(undefined)
                    run(async () => {
                      await engine.insertDocumentCard!(target)
                    })
                  }}
                />
              )}
              <small>
                {tr('Documents that link here · {count}', { count: state.backlinks.length })}
              </small>
              {state.backlinks.length > 0 && !archived && (
                <Backlinks path={details} open={open} project={p} />
              )}
              <hr />
              <small>{tr('Documents linked from here · {count}', { count: links.length })}</small>
              {links.map(
                (v) =>
                  v && (
                    <button key={v.id} onClick={() => open(v.id)}>
                      <FileText />
                      {v.title || tr('Untitled')}
                    </button>
                  )
              )}
              {!links.length && !state.backlinks.length && canWrite && (
                <small>{tr('Type @ or [[ in the text to link another document.')}</small>
              )}
            </>
          )}
        </aside>
      )}
    </section>
  )
}
