// Adapted 2026-12-18 from AddPageButton by AFFiNE contributors (MIT).
// https://github.com/toeverything/AFFiNE/blob/133be91a5d7131b8a5126e94f2b1ff5278b06bb3/packages/frontend/core/src/modules/app-sidebar/views/add-page-button/index.tsx
// The Aibo board owns the view. Templates, history and links share the same project identity.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArchiveRestore,
  ChevronDown,
  FilePlus2,
  FileText,
  Files,
  House,
  LayoutTemplate,
  Network,
  PanelLeft,
  Search,
  Star,
  Trash2,
  X
} from 'lucide-react'
import { post, RequestError } from '@aibo/client'
import type { BoardCard } from '@aibo/protocol'
import type { DocumentMode } from '@aibo/canvas-bridge'
import { tr } from '@aibo/words'
import { Status, updated, useEvents, useHost, useResource, type Spotlight } from '../shared'
import { scopePath } from '../areas'
import { useKept } from '../way-back'
import type { DocumentTarget } from '../links'
import { date, useDocumentPreferences, useProjectHome } from './preferences'
import { type DocumentSync, type PageSummary, type PageData, type ReferenceLocation } from './sync'
import { Page } from './page'
import './style.css'

type Props = {
  path: string
  areaId: string
  p: string
  cards: BoardCard[]
  active: boolean
  homeActivation?: number
  target?: DocumentTarget
  spot?: Spotlight
  title: (name?: string) => void
  reload: () => void
  command?: { type: string }
  children: (tools: ReactNode, showing: boolean) => ReactNode
}
export type CreateOptions = {
  mode?: DocumentMode
  title?: string
  fromId?: string
  fromRevision?: number
  initialText?: string
}
type Selection = { id: string; mode?: DocumentMode; focus?: boolean; location?: ReferenceLocation }
type Filter = 'all' | 'starred' | 'templates' | 'trash'
const filters = {
  all: tr('All'),
  starred: tr('Favourites'),
  templates: tr('Template'),
  trash: tr('Trash')
} as const

// The shell can keep several areas of one project mounted. A suspended
// editor owns its draft until it can safely hand the document to another area.
type Owner = { handoff: () => Promise<boolean>; editor: () => DocumentSync | undefined }
const owners = new Map<string, Owner>()
export async function flushDocuments(user: string, project: string, cards: BoardCard[]) {
  for (const c of cards) {
    if (c.payload.documentId !== c.id) continue
    const editor = owners.get(JSON.stringify([user, project, c.id]))?.editor()
    if (editor?.dirty && !(await editor.flush())) return false
  }
  return true
}

export function Documents({
  path,
  areaId,
  p,
  cards,
  active,
  homeActivation,
  target,
  spot,
  title,
  reload,
  command,
  children
}: Props) {
  const { client, run, notify, writable, workspace, user } = useHost()
  const scope = JSON.stringify([user.id, workspace.id, p])
  const preferences = useDocumentPreferences(scope)
  const { home, setHome } = useProjectHome(user.id, p)
  const { settings, change, star } = preferences
  const [selection, select] = useState<Selection>()
  const [hidden, suspend] = useState(false)
  const [drawer, show] = useState(settings.pinned)
  const [filter, filterBy] = useState<Filter>('all')
  const [search, query] = useState('')
  const [text, setText] = useState('')
  const [menu, drop] = useState(false)
  const [busy, work] = useState(false)
  const busyRef = useRef(false)
  const dialog = useRef<HTMLDivElement>(null)
  const outer = useRef<HTMLDivElement>(null)
  const current = useRef<DocumentSync | undefined>(undefined)
  const board = !selection || hidden
  const base = path + '/documents'
  const visible = active && (drawer || menu || !!settings.template || !!selection)
  const entries = useResource<PageSummary[]>(visible ? base : undefined)
  const list = useResource<PageSummary[]>(
    visible && drawer && (text || filter === 'trash')
      ? base + '?' + new URLSearchParams({ archived: filter === 'trash' ? '1' : '0', q: text })
      : undefined
  )
  const binUrl = scopePath(path + '/board/trash', areaId)
  const bin = useResource<{ id: string; title: string; revision: number; removedAt: string }[]>(
    visible && drawer && filter === 'trash' ? binUrl : undefined
  )
  const removed = bin.data?.filter((item) =>
    item.title.toLocaleLowerCase().includes(text.toLocaleLowerCase())
  )
  const result = text || filter === 'trash' ? list : entries
  const templates = entries.data?.filter((item) => item.template) ?? []
  const favorite = (id: string) => settings.starred.includes(id)
  const shown = result.data?.filter((item) =>
    filter === 'starred' ? favorite(item.id) : filter === 'templates' ? item.template : true
  )
  const choices = useMemo(
    () =>
      cards
        .filter((c) => c.payload.documentId === c.id)
        .map((c) => ({ id: c.id, title: String(c.payload.title || tr('Untitled')) })),
    [cards]
  )
  const last = useRef<DocumentTarget | undefined>(undefined)
  const lastSpot = useRef<Spotlight | undefined>(undefined)
  const homePage = choices.find((item) => item.id === home)
  const ownerKey = (id: string) => JSON.stringify([user.id, p, id])
  const navigation = useRef(0)
  // Asked for while the open document was still being put away. It comes right after.
  const asked = useRef<{ request: number; go: () => void } | undefined>(undefined)
  const selectedId = selection?.id
  const resume = useRef<Selection | undefined>(undefined)
  const mode = useRef<DocumentMode | undefined>(undefined)
  const [changing, setChanging] = useState<string>()
  const changingRef = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    if (!selectedId) return
    const id = selectedId
    const key = ownerKey(id)
    const owner: Owner = { handoff, editor: () => current.current }
    async function handoff() {
      if (active) return false
      const sync = current.current
      if (sync?.dirty && !(await sync.flush())) return false
      if (owners.get(key) !== owner || current.current?.dirty) return false
      // Reload the latest revision in this area's last view when it regains focus.
      if (!hidden) resume.current = { id, mode: mode.current }
      select(undefined)
      title(undefined)
      return true
    }
    owners.set(key, owner)
    return () => {
      if (owners.get(key) === owner) owners.delete(key)
    }
  }, [user.id, p, selectedId, active, hidden, title])
  function chooseHome(id?: string) {
    if (!setHome(id))
      notify(tr("Couldn't save the home setting. Check the storage space of the browser."))
    else
      notify(
        id
          ? tr('On this device the project now opens with this document.')
          : tr('This document is no longer the project home.')
      )
  }
  const requery = () => {
    entries.reload()
    list.reload()
    bin.reload()
  }
  useEvents((e) => {
    if (!visible || !('projectId' in e) || e.projectId !== p) return
    if (e.type === 'board:changed' || (e.type === 'aibo:insert_card' && e.cardType === 'material'))
      requery()
  })
  useEffect(() => {
    const timer = setTimeout(() => setText(search.trim()), 140)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => {
    if (!active) drop(false)
    if (!active || !menu) return
    const outside = (e: PointerEvent) => {
      if (!dialog.current?.contains(e.target as Node)) drop(false)
    }
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        drop(false)
      }
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', close, true)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', close, true)
    }
  }, [active, menu])
  async function acquire() {
    if (busyRef.current) return false
    busyRef.current = true
    work(true)
    const sync = current.current
    if (sync?.dirty && !(await sync.flush())) {
      suspend(false)
      notify(tr('First check that the open document is saved.'))
      asked.current = undefined
      release()
      return false
    }
    return true
  }
  function release() {
    busyRef.current = false
    work(false)
    const wish = asked.current
    asked.current = undefined
    if (wish?.request === navigation.current) wish.go()
  }
  function showSelection(next: Selection) {
    drop(false)
    if (!settings.pinned || (outer.current?.clientWidth ?? 0) < 720) show(false)
    suspend(false)
    select(next)
  }
  function open(id: string, mode?: DocumentMode, location?: ReferenceLocation) {
    if (busyRef.current) {
      // A link can arrive while the home of the project is being opened. The last wish wins.
      asked.current = { request: ++navigation.current, go: () => open(id, mode, location) }
      return
    }
    if (selection?.id === id && !location && !mode) {
      showSelection(selection)
      return
    }
    const request = ++navigation.current
    run(async () => {
      if (!(await acquire())) return
      try {
        const handoff = id !== selectedId && owners.get(ownerKey(id))?.handoff
        if (handoff && !(await handoff())) {
          notify(tr('Check that documents open in other work areas are saved.'))
          return
        }
        if (request !== navigation.current || current.current?.dirty) return
        showSelection({ id, mode, location })
      } finally {
        release()
      }
    })
  }
  async function produce(options: CreateOptions) {
    const page = await client.request<PageData>(base, post(options))
    reload()
    requery()
    return page
  }
  function create(options: CreateOptions) {
    drop(false)
    const request = navigation.current
    run(async () => {
      if (!(await acquire())) return
      try {
        const page = await produce(options)
        if (request === navigation.current && !current.current?.dirty)
          showSelection({ id: page.id, mode: page.mode, focus: true })
        else notify(tr('Added a new document to the library.'))
      } finally {
        release()
      }
    })
  }
  function createDefault() {
    const template = templates.find((row) => row.id === settings.template)
    if (template) create({ fromId: template.id })
    else if (settings.mode === 'ask') drop(true)
    else create({ mode: settings.mode })
  }
  const done = useRef<{ type: string } | undefined>(undefined)
  useEffect(() => {
    if (!active || !command || command === done.current) return
    done.current = command
    if (command.type === 'document') createDefault()
    else materials()
  }, [active, command])
  function clearSelection() {
    navigation.current++
    select(undefined)
    title(undefined)
  }
  function dismiss() {
    clearSelection()
    requery()
    reload()
  }
  function materials() {
    navigation.current++
    suspend(true)
    title(undefined)
    drop(false)
    void current.current?.flush()
  }
  // What lies in the first tab, to come back to: the canvas or one document.
  const lying = useRef({ board, selection, open, materials })
  lying.current = { board, selection, open, materials }
  useKept(() => {
    const { board, selection } = lying.current
    const id = board ? undefined : selection!.id
    const kind = mode.current
    return () => {
      const now = lying.current
      if (!id) {
        if (!now.board) now.materials()
      } else if (now.board || now.selection!.id !== id)
        now.open(id, now.selection?.id === id ? undefined : kind)
    }
  })
  const entered = useRef<number | undefined>(undefined)
  const previousHome = useRef(home)
  useEffect(() => {
    if (!active) {
      navigation.current++
      if (homeActivation === undefined) entered.current = undefined
      return
    }
    const token = homeActivation ?? 0
    const entering = entered.current !== token
    entered.current = token
    const reset = previousHome.current && !home
    if (home || entering) previousHome.current = home
    const previous = resume.current
    resume.current = undefined
    // Preference and card updates refresh controls only. Explicit destinations
    // win over home, including an offline spotlight that needs the materials.
    if (spot && spot !== lastSpot.current) {
      lastSpot.current = spot
      materials()
    } else if (target && target !== last.current) {
      last.current = target
      open(target.id, target.mode)
    } else if (entering && !spot && !current.current?.dirty) {
      if (homePage) open(homePage.id)
      else if (home || reset) materials()
    } else if (previous && !selection && choices.some((c) => c.id === previous.id)) {
      open(previous.id, previous.mode)
    }
  }, [active, homeActivation, target, spot, home])
  useEffect(() => {
    if (!active || !drawer) return
    const dismiss = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.isComposing ||
        e.defaultPrevented ||
        !outer.current?.contains(e.target as Node)
      )
        return
      if ((e.target as Element)?.closest?.('.aibo-document')) return
      if (search) query('')
      else if (!settings.pinned) show(false)
      e.preventDefault()
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [active, drawer, settings.pinned, search])
  function starButton(item: PageSummary) {
    return (
      <button
        title={favorite(item.id) ? tr('Remove from favourites') : tr('Add to favourites')}
        aria-pressed={favorite(item.id)}
        onClick={() => star(item.id)}
      >
        <Star fill={favorite(item.id) ? 'currentColor' : 'none'} />
      </button>
    )
  }
  function changeTrash(id: string, revision: number, archived: boolean, name: string) {
    if (!writable) return
    if (changingRef.current || (archived && busyRef.current)) {
      notify(tr('Try again when the document is ready.'))
      return
    }
    changingRef.current = id
    setChanging(id)
    const path = base + '/' + id
    const sync = owners.get(ownerKey(id))?.editor()
    const refresh = () => {
      const owner = owners.get(ownerKey(id))?.editor()
      if (owner?.path === path) void owner.pull()
      requery()
      reload()
    }
    run(async () => {
      try {
        // The list can lag behind typing, including in a suspended area.
        // Never archive a draft that failed to save or a newer unseen revision.
        if (archived && sync?.path === path) {
          if (!(await sync.flush())) {
            notify(tr("Something isn't saved yet. Save the document and try again."))
            return
          }
          if (current.current === sync && selection?.id === id && !hidden) revision = sync.revision
        }
        const saved = await client.request<{ revision: number }>(
          path,
          updated('PUT', { revision, archived })
        )
        if (archived) {
          if (current.current?.path === path && !current.current.dirty) clearSelection()
          const label = name.length > 20 ? Array.from(name).slice(0, 19).join('') + '…' : name
          notify(tr('Moved “{label}” to the trash.', { label }), () => restore(id, saved.revision))
        } else notify(tr('Put the document back on the board.'))
        refresh()
      } catch (error) {
        // A failed network write must not replace the editor with a failed
        // board reload. Conflicts and revoked access require new server data.
        if (error instanceof RequestError && [401, 403, 404, 409].includes(error.status)) refresh()
        throw error
      } finally {
        changingRef.current = undefined
        setChanging(undefined)
      }
    })
  }
  function archive(item: Pick<PageSummary, 'id' | 'revision' | 'title'>) {
    changeTrash(item.id, item.revision, true, item.title || tr('Untitled'))
  }
  function restoreCard(id: string, revision: number) {
    if (!writable || changingRef.current) return
    changingRef.current = id
    setChanging(id)
    run(async () => {
      try {
        await client.request(binUrl, post({ items: [{ id, revision }], restore: true }))
      } finally {
        changingRef.current = undefined
        setChanging(undefined)
        requery()
        reload()
      }
    }, tr('Put back on the home.'))
  }
  function restore(id: string, revision: number) {
    changeTrash(id, revision, false, '')
  }
  const homeButton = homePage && (
    <button
      className="dp-home"
      aria-label={tr('Open project home')}
      title={tr('Project home · {title}', { title: homePage.title })}
      onClick={() => open(homePage.id)}
    >
      <House /> <span>{tr('Project home')}</span>
    </button>
  )
  const library = (
    <button
      className="dp-files"
      aria-label={tr('Library')}
      title={tr('Library')}
      aria-pressed={drawer}
      onClick={() => show(!drawer)}
    >
      <Files />
      <span>{tr('Library')}</span>
    </button>
  )
  const make = writable && (
    <div ref={dialog} className="dp-create">
      <button
        title={tr('New document')}
        aria-label={tr('New document')}
        disabled={busy || (!!settings.template && !entries.data && !entries.error)}
        onClick={createDefault}
      >
        <FilePlus2 />
        <span>{tr('New document')}</span>
      </button>
      <button
        title={tr('Options for a new document')}
        aria-label={tr('Options for a new document')}
        aria-expanded={menu}
        onClick={() => drop(!menu)}
      >
        <ChevronDown />
      </button>
      {menu && (
        <div className="dp-menu dp-add" aria-label={tr('Options for a new document')}>
          <button onClick={() => create({ mode: 'page' })}>
            <FileText />
            {tr('Blank page')}
          </button>
          <button onClick={() => create({ mode: 'edgeless' })}>
            <Network />
            {tr('Blank canvas')}
          </button>
          {templates.map((row) => (
            <button key={row.id} onClick={() => create({ fromId: row.id })}>
              <LayoutTemplate />
              <span className="d-truncate">{row.title || tr('Untitled')}</span>
            </button>
          ))}
          <hr />
          <label>
            {tr('Default view')}
            <select
              aria-label={tr('Default view')}
              value={settings.mode}
              onChange={(e) =>
                change({ mode: e.target.value as DocumentMode | 'ask', template: undefined })
              }
            >
              <option value="page">{tr('Page')}</option>
              <option value="edgeless">{tr('Canvas')}</option>
              <option value="ask">{tr('Ask every time')}</option>
            </select>
          </label>
          {!!templates.length && (
            <label>
              {tr('Default template')}
              <select
                aria-label={tr('Default template')}
                value={settings.template || ''}
                onChange={(e) => change({ template: e.target.value || undefined })}
              >
                <option value="">{tr('None')}</option>
                {templates.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.title || tr('Untitled')}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
    </div>
  )
  return (
    <div
      ref={outer}
      className="dp-shell"
      aria-busy={busy}
      data-active-document={board ? undefined : selection.id}
    >
      {drawer && (
        <aside className="dp-library" aria-label={tr('Library')}>
          <div className="d-row">
            <strong>{tr('Library')}</strong>
            <button
              className="d-end"
              aria-label={tr('Pin the library')}
              aria-pressed={settings.pinned}
              onClick={() => change({ pinned: !settings.pinned })}
            >
              <PanelLeft />
            </button>
            <button
              aria-label={tr('Close the library')}
              onClick={() => {
                show(false)
                change({ pinned: false })
              }}
            >
              <X />
            </button>
          </div>
          <label className="dp-filter">
            <Search />
            <input
              type="search"
              aria-label={tr('Find documents')}
              placeholder={tr('Search titles and text')}
              value={search}
              maxLength={255}
              onChange={(e) => query(e.target.value)}
            />
          </label>
          <div className="dp-kinds">
            {(Object.keys(filters) as Filter[]).map((key) => (
              <button
                key={key}
                title={filters[key]}
                aria-label={filters[key]}
                aria-pressed={filter === key}
                onClick={() => filterBy(key)}
              >
                {key === 'trash' ? <Trash2 /> : filters[key]}
              </button>
            ))}
          </div>
          <div className="dp-entries">
            {!shown ? (
              <Status {...result} />
            ) : !shown.length && !(filter === 'trash' && (!removed || removed.length)) ? (
              <p>
                {text
                  ? tr('Nothing found here.')
                  : filter === 'all'
                    ? tr('Write in a new document, or spread out a canvas.')
                    : filter === 'templates'
                      ? tr('You can turn a document into a template from its menu.')
                      : filter === 'trash'
                        ? tr('The trash is empty.')
                        : tr('No documents under {filters}.', { filters: filters[filter] })}
              </p>
            ) : (
              shown.map((item) => (
                <div className="dp-entry" key={item.id} aria-busy={changing === item.id}>
                  <button
                    title={item.title || tr('Untitled')}
                    aria-current={!board && selection.id === item.id}
                    onClick={() => open(item.id, item.mode)}
                    onKeyDown={(e) => {
                      if (
                        e.key !== 'Delete' ||
                        e.repeat ||
                        e.nativeEvent.isComposing ||
                        !writable ||
                        item.archivedAt
                      )
                        return
                      e.preventDefault()
                      archive(item)
                    }}
                  >
                    {item.mode === 'edgeless' ? <Network /> : <FileText />}
                    <span className="d-truncate">
                      <strong className="d-truncate">{item.title || tr('Untitled')}</strong>
                      <small className="d-truncate">{item.excerpt || date(item.updatedAt)}</small>
                    </span>
                  </button>
                  {!item.archivedAt && (
                    <>
                      <button
                        title={
                          item.id === home
                            ? tr('No longer the project home')
                            : tr('Make it the project home')
                        }
                        aria-label={
                          (item.title || tr('Untitled')) +
                          (item.id === home ? ' ' + tr('No longer home') : ' ' + tr('Make it home'))
                        }
                        aria-pressed={item.id === home}
                        className="dp-set-home"
                        onClick={() => chooseHome(item.id === home ? undefined : item.id)}
                      >
                        <House fill={item.id === home ? 'currentColor' : 'none'} />
                      </button>
                      {starButton(item)}
                    </>
                  )}
                  {writable &&
                    (item.archivedAt ? (
                      <button
                        title={tr('Restore')}
                        disabled={!!changing}
                        onClick={() => restore(item.id, item.revision)}
                      >
                        <ArchiveRestore />
                      </button>
                    ) : (
                      <button
                        className="dp-trash"
                        title={tr('Move to trash')}
                        aria-label={tr('Move {note} to the trash', {
                          note: item.title || tr('Untitled')
                        })}
                        disabled={busy || !!changing}
                        onClick={() => archive(item)}
                      >
                        <Trash2 />
                      </button>
                    ))}
                </div>
              ))
            )}
            {filter === 'trash' &&
              (!removed ? (
                <Status {...bin} />
              ) : (
                removed.map((item) => (
                  <div className="dp-entry" key={item.id} aria-busy={changing === item.id}>
                    <span className="d-truncate">
                      <strong className="d-truncate">{item.title}</strong>
                      <small>{tr('Home · {date}', { date: date(item.removedAt) })}</small>
                    </span>
                    {writable && (
                      <button
                        className="d-end"
                        title={tr('Restore')}
                        aria-label={tr('Put {title} back on the home', { title: item.title })}
                        disabled={!!changing}
                        onClick={() => restoreCard(item.id, item.revision)}
                      >
                        <ArchiveRestore />
                      </button>
                    )}
                  </div>
                ))
              ))}
          </div>
        </aside>
      )}
      <div className="dp-main">
        <div className="dp-view" hidden={!board}>
          {children(
            <>
              {board && homeButton}
              {board && library}
              {board && make}
              {selection && board && selection.id !== homePage?.id && (
                <button title={tr('Previous document')} onClick={() => suspend(false)}>
                  {tr('Continue writing')}
                </button>
              )}
            </>,
            board
          )}
        </div>
        {selection && (
          <div className="dp-view" hidden={board}>
            <Page
              key={selection.id}
              {...{
                path,
                p,
                active: active && !board,
                options: selection,
                scope,
                choices,
                current,
                preferences,
                home,
                chooseHome,
                open,
                create,
                produce,
                dismiss,
                archive,
                changing: changing === selection.id,
                rememberMode: (value: DocumentMode) => {
                  mode.current = value
                },
                restore,
                reload: () => {
                  reload()
                  requery()
                },
                title
              }}
              tools={
                <>
                  {!board && selection.id !== home && homeButton}
                  {!board && library}
                  {!board && make}
                </>
              }
              back={materials}
            />
          </div>
        )}
      </div>
    </div>
  )
}
