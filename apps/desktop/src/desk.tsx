import { useCallback, useEffect, useRef, useState } from 'react'
import { Part, post, projectPath } from '@aibo/client'
import {
  type AgentChoice,
  type BoardCard,
  type Project,
  type SessionAnchor,
  type Tab,
  TabSpace
} from '@aibo/protocol'
import { Check, Columns2, FileText, Globe, RotateCcw, Sparkles, SquareTerminal } from 'lucide-react'
import { tr } from '@aibo/words'
import { pickNextActiveTab, pushRecentTabId, sanitizeRecentTabIds } from './orca'
import {
  Dialog,
  Status,
  failure,
  localReview,
  string,
  titleOf,
  updated,
  useEvents,
  useHost,
  useResource,
  webUrl,
  type Spotlight
} from './shared'
import { Board, type BoardCommand } from './board'
import { SourceFile, fileAddress, filePath } from './source-file'
import { PlusMenu } from './plus-menu'
import { TabIcon, TabStrip } from './tab-strip'
import { getProjectHome } from './documents/preferences'
import { LocalWeb } from './local-web'
import { LocalTerminal } from './local-terminal'
import { useSessions, type CloseTab, type SessionRef } from './sessions'
import { carried, dropped, type Carried, type Place } from './carry'
import { scopeKey, scopePath } from './areas'
import { useFront, useHandTab } from './hand'
import { guideTo, whenVisible, type ReportTarget } from './guidance'
import { useKept } from './way-back'
import type { DocumentTarget } from './links'
import { Browser, Viewer, Terminal, type TabDraft } from './surfaces'

const names = { web: tr('Web browser'), terminal: tr('Terminal'), vm: tr('Remote VM') }
const status = {
  active: tr('In progress'),
  waiting_approval: tr('Waiting for approval'),
  waiting_2fa: tr('Waiting for login'),
  completed: tr('Done'),
  archived: tr('Archived')
}
// Only the live instruction stream can mark a newly created local shell.
// Neither the saved layout nor a socket receipt carries this flag.
/** Something to show again in a tab, or to take out onto the canvas. Each click is a new object. */
export type Reopened = {
  url?: string
  page?: { id: string; url: string; title: string }
  path?: string
  session?: SessionRef
  out?: Carried
}
const handled = new WeakSet<Reopened>()
type DeskTarget = Spotlight & { startShell?: boolean }
type Props = {
  project: Project
  areaId: string
  active: boolean
  homeVisits: number
  target?: DeskTarget
  documentTarget?: DocumentTarget
  reportTarget?: ReportTarget
  reopened?: Reopened
  setSight: (title: string) => void
}

function useTabs(path: string, areaId: string) {
  const endpoint = scopePath(path + '/tabs', areaId)
  const { client, notify, workspace } = useHost()
  const [space, set] = useState<TabSpace>()
  const latest = useRef<TabSpace | undefined>(undefined)
  const history = useRef<string[]>([])
  const queue = useRef(Promise.resolve())
  const unsaved = useRef(false)
  const [error, fail] = useState<unknown>()
  const [retry, reload] = useState(0)
  const [kept, keep] = useState<Set<string>>(new Set())
  function apply(next: TabSpace, saved = false) {
    latest.current = next
    if (saved) keep(new Set(next.tabs.map((t) => t.id)))
    history.current = pushRecentTabId(
      sanitizeRecentTabIds(
        history.current,
        next.tabs.map((t) => t.id)
      ),
      next.activeTabId
    )
    set(next)
  }
  useEffect(() => {
    let alive = true
    client.request<TabSpace>(endpoint).then(
      (next) => {
        if (alive) apply(next, true)
      },
      (e) => {
        if (alive) fail(e)
      }
    )
    return () => {
      alive = false
    }
  }, [endpoint, retry])
  function persist(next: TabSpace) {
    if (next.tabs.length > 128) {
      notify(tr('Close a tab and try again.'))
      return
    }
    apply(next)
    unsaved.current = true
    queue.current = queue.current.then(async () => {
      try {
        await client.request(endpoint, updated('PUT', next))
        if (latest.current === next) unsaved.current = false
        // A terminal asks Core for its saved tab before it can start.
        keep(new Set(next.tabs.map((t) => t.id)))
        fail(undefined)
      } catch (e) {
        fail(e)
        notify(tr("Couldn't save the tabs · {failure}", { failure: failure(e) }))
      }
    })
  }
  function select(id: string) {
    const s = latest.current!
    if (id !== s.activeTabId && s.tabs.some((t) => t.id === id)) persist({ ...s, activeTabId: id })
  }
  async function spotlightTab(
    target: Extract<DeskTarget, { type: 'aibo:spotlight' }>,
    current: () => boolean
  ) {
    const id = target.tabId
    // Read the new tab before an older queued PUT can replace the server layout.
    // Only merge ordinary display tabs if local writes overlap.
    const before = latest.current!
    const pending = unsaved.current
    const saved = await client.request(endpoint)
    if (!current()) return
    const remote = TabSpace.parse(saved)
    const tab = remote.tabs.find((t) => t.id === id)
    if (!tab || remote.projectId !== before.projectId) return notify(tr('That tab was closed.'))
    const local = latest.current!
    const existing = before.tabs.find((t) => t.id === id)
    if (tab.kind === 'terminal' || existing?.kind === 'terminal' || target.startShell) {
      // A session can be switched or closed in another window. Never revive
      // a stale terminal from this window's cache or merge it into a pending PUT.
      const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
      const valid = (t: Tab) =>
        t.kind === 'terminal' &&
        !t.anchorId &&
        !t.url &&
        uuid.test(t.id) &&
        (localReview
          ? !t.resourceId && t.launch?.agent === 'shell' && !t.launch.model
          : areaId === 'main' && !t.launch && !!t.resourceId && uuid.test(t.resourceId))
      if (
        workspace.role !== 'owner' ||
        pending ||
        local !== before ||
        remote.activeTabId !== id ||
        (target.areaId ?? 'main') !== areaId ||
        target.projectId !== remote.projectId ||
        !valid(tab) ||
        (existing && (!valid(existing) || existing.resourceId !== tab.resourceId))
      )
        return notify(tr('The terminal changed. Look at the list again.'))
      apply(remote, true)
      return
    }
    if (localReview && (tab.kind !== 'web' || tab.anchorId)) return notify(tr('That tab was closed.'))
    if (!pending && local === before) {
      apply(remote, true)
      select(id)
      return
    }
    const match = local.tabs.find(
      (t) => t.id === id || (tab.kind === 'web' && t.kind === 'web' && !t.anchorId && t.url === tab.url)
    )
    persist({
      ...local,
      tabs: match ? local.tabs : [...local.tabs, tab],
      activeTabId: local.activeTabId === before.activeTabId ? (match?.id ?? id) : local.activeTabId
    })
  }
  /** A tab Aibo opened, moved on or closed while the person was at something else. Core has saved it. */
  function follow({ id, url, title }: { id: string; url?: string; title?: string }) {
    const s = latest.current
    if (!s) return
    const known = s.tabs.find((t) => t.id === id)
    if (!url || !title) {
      if (!known || s.activeTabId === id) return
      const next = { ...s, tabs: s.tabs.filter((t) => t !== known) }
      return unsaved.current ? persist(next) : apply(next, true)
    }
    if (known && (known.kind !== 'web' || (known.url === url && known.title === title))) return
    const next: TabSpace = {
      ...s,
      tabs: known
        ? s.tabs.map((t) => (t === known ? { ...t, url, title } : t))
        : [...s.tabs, { id, kind: 'web', url, title }]
    }
    // Words of this window that are still on their way would take it off the list again.
    if (unsaved.current) persist(next)
    else apply(next, true)
  }
  function add(tab: Omit<Tab, 'id'>, after?: string, id: string = crypto.randomUUID()) {
    const s = latest.current!
    const match =
      tab.resourceId &&
      s.tabs.find(
        (t) => t.resourceId === tab.resourceId && t.kind === tab.kind && t.anchorId === tab.anchorId
      )
    if (match) return select(match.id)
    // A tab opened from another one stands next to it, as in a browser.
    const at = after ? s.tabs.findIndex((t) => t.id === after) + 1 : 0
    const tabs = [...s.tabs]
    tabs.splice(at || tabs.length, 0, { ...tab, id })
    persist({ ...s, activeTabId: id, tabs })
  }
  function move(id: string, before?: string) {
    const s = latest.current!
    const tab = s.tabs.find((t) => t.id === id)
    if (!tab || s.tabs[0] === tab || before === s.tabs[0].id) return
    const rest = s.tabs.filter((t) => t !== tab)
    const at = before ? rest.findIndex((t) => t.id === before) : rest.length
    if (at < 1) return
    rest.splice(at, 0, tab)
    if (rest.some((t, i) => t !== s.tabs[i])) persist({ ...s, tabs: rest })
  }
  function patch(id: string, data: Partial<Tab>) {
    const s = latest.current!
    persist({ ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...data } : t)) })
  }
  function restore(
    previous: TabSpace,
    closed: Tab[],
    drafts: Map<string, TabDraft>,
    edits: Map<string, TabDraft>
  ) {
    const current = latest.current
    if (!current || current.projectId !== previous.projectId) return
    const tabs = [...current.tabs]
    const restored = closed.filter((tab) => !tabs.some((next) => tab.id === next.id))
    if (tabs.length + restored.length > 128) return notify(tr('Close a tab and try again.'))
    for (const tab of restored) {
      tabs.splice(previous.tabs.indexOf(tab), 0, tab)
      const edit = edits.get(tab.id)
      if (edit) drafts.set(tab.id, edit)
    }
    const activeTabId = restored.some((t) => t.id === previous.activeTabId)
      ? previous.activeTabId
      : current.activeTabId
    persist({ ...current, tabs, activeTabId })
    return queue.current
  }
  function close(ids: string[]) {
    let s = latest.current!
    for (const id of ids) {
      if (id === s.tabs[0].id) continue
      const next =
        id === s.activeTabId
          ? pickNextActiveTab(
              s.tabs.map((t) => t.id),
              history.current,
              id
            )
          : s.activeTabId
      s = { ...s, activeTabId: next || s.tabs[0].id, tabs: s.tabs.filter((t) => t.id !== id) }
    }
    persist(s)
  }
  return {
    space,
    kept,
    move,
    error,
    apply,
    select,
    spotlightTab,
    follow,
    patch,
    add,
    close,
    restore,
    snapshot: () => latest.current,
    wait: () => queue.current,
    retry: () => (space ? persist(space) : reload((n) => n + 1))
  }
}

// The shell passes the same initial document link to each selected area.
// Consume that navigation once per window, before it can replace another area's tab.
const handledLinks = new WeakSet<DocumentTarget | ReportTarget>()

export function Desk({
  active,
  project,
  areaId,
  homeVisits,
  target,
  setSight,
  documentTarget,
  reportTarget,
  reopened
}: Props) {
  const { client, writable, notify, run, open, focus, workspace, forgetRefs, user } = useHost()
  const p = project.id,
    path = projectPath(workspace.id, p)
  const scoped = (part: string) => scopePath(path + part, areaId)
  const tabs = useTabs(path, areaId)
  const { space } = tabs
  const sessions = useSessions()
  const anchors = useResource<SessionAnchor[]>(scoped('/anchors'))
  const cards = useResource<BoardCard[]>(scoped('/board'))
  // A file dropped on the companion need not be selected on the canvas. Only
  // prune IDs that disappeared between two successful reads of the same board.
  // A stale response must not detach a new upload or clear a background draft.
  const confirmed = useRef<{ project: string; area: string; ids: Set<string> } | undefined>(undefined)
  useEffect(() => {
    if (!cards.data) return
    const before = confirmed.current
    const ids = new Set(cards.data.map((c) => c.id))
    confirmed.current = { project: p, area: areaId, ids }
    if (before?.project !== p || before.area !== areaId) return
    const gone = new Set([...before.ids].filter((id) => !ids.has(id)))
    if (gone.size) forgetRefs(p, areaId, gone)
  }, [cards.data, p, areaId, forgetRefs])
  const [dialog, popup] = useState<string>()
  const [plus, showPlus] = useState<HTMLElement>()
  const [command, order] = useState<BoardCommand>()
  const [tabHover, lightCard] = useState<string | null>(null),
    [cardHover, lightTab] = useState<string | null>(null)
  const [split, take] = useState<string>()
  const [spot, point] = useState<Spotlight>()
  const seen = useRef<Spotlight | undefined>(undefined)
  const focusedWeb = useRef<Spotlight | undefined>(undefined)
  const [opened, openDocument] = useState<DocumentTarget>()
  // Explicit navigation goes to the project home. Returning from a global tool
  // or switching between working folders preserves each workspace's current tab.
  const [boardVisits, visitBoard] = useState(0)
  const [documentTitle, setDocumentTitle] = useState<string>()
  const lastVisit = useRef(0)
  useEffect(() => {
    if (!active || !space || lastVisit.current === homeVisits) return
    lastVisit.current = homeVisits
    point(undefined)
    tabs.select(space.tabs[0].id)
  }, [active, space, homeVisits])
  function selectTab(id: string) {
    if (space?.tabs[0].id === id) {
      // Reselecting the open document's tab returns to the board unless the
      // user chose a home document. Switching back from another tab resumes it.
      if (space.activeTabId === id && documentTitle && !getProjectHome(user.id, p))
        point({ type: 'aibo:spotlight', projectId: p, areaId, tabId: 'board', durationMs: 2500 })
      else {
        point(undefined)
        visitBoard((n) => n + 1)
      }
    }
    tabs.select(id)
  }
  useEffect(() => {
    if (!active || !space || !documentTarget || handledLinks.has(documentTarget)) return
    handledLinks.add(documentTarget)
    tabs.select(space.tabs[0].id)
    openDocument(documentTarget)
  }, [documentTarget, active, space])
  // A manual link can also be waiting for the card. Once the user changes
  // tabs or leaves this desk, a later board refresh must not select it.
  useEffect(() => {
    if (!active || !space || !reportTarget) return
    return () => {
      handledLinks.add(reportTarget)
    }
  }, [active, space?.activeTabId, reportTarget])
  const headingTarget = useRef<ReportTarget | undefined>(undefined)
  useEffect(() => {
    if (!active || !space || !reportTarget || handledLinks.has(reportTarget)) return
    const c = cards.data?.find((c) => c.id === reportTarget.id && c.cardType === 'artifact')
    if (!c) {
      const timeout = setTimeout(() => {
        handledLinks.add(reportTarget)
        notify(tr("Can't find this result. Check the trash of the home and your access."))
      }, 2200)
      return () => clearTimeout(timeout)
    }
    handledLinks.add(reportTarget)
    headingTarget.current = reportTarget
    preview(c)
  }, [active, space, reportTarget, cards.data])
  const focused = space?.tabs.find((t) => t.id === space.activeTabId)
  useKept(() => {
    const id = focused?.id
    return id ? () => tabs.select(id) : undefined
  })
  const slot = scopeKey(p, areaId)
  const handTab = useHandTab(slot)
  useFront(slot, active ? focused?.id : undefined)
  const quiet = useRef(tabs.follow)
  quiet.current = tabs.follow
  /** To the page Aibo is at: its tab, or its place on the canvas. */
  const toHand = useRef((_id: string) => {})
  toHand.current = (id) => {
    if (space?.tabs.some((t) => t.id === id)) return tabs.select(id)
    const card = cards.data?.find((c) => c.payload.refType === 'window' && c.payload.refId === id)
    if (card) focus(p, card.id)
  }
  useEffect(() => {
    type Here = { projectId: string; areaId: string; tabId: string }
    const here = (at: Here) => at.projectId === p && at.areaId === areaId
    const follow = (e: Event) => {
      const { detail } = e as CustomEvent<Here & Parameters<typeof tabs.follow>[0]>
      if (here(detail)) quiet.current(detail)
    }
    const show = (e: Event) => {
      const { detail } = e as CustomEvent<Here>
      if (here(detail)) toHand.current(detail.tabId)
    }
    window.addEventListener('aibo:quiet-tab', follow)
    window.addEventListener('aibo:hand-tab', show)
    return () => {
      window.removeEventListener('aibo:quiet-tab', follow)
      window.removeEventListener('aibo:hand-tab', show)
    }
  }, [p, areaId])
  useEffect(() => {
    if (!active || !focused?.resourceId || focused.kind !== 'file') return
    const id = focused.resourceId
    // Consume the heading only on arrival, not on a later return to this file.
    const requested = headingTarget.current
    if (requested?.id === id) headingTarget.current = undefined
    const selector =
      '.d-desk:not([hidden]) .d-surface:not([hidden]) article[data-report="' + CSS.escape(id) + '"]'
    return whenVisible(
      () => document.querySelector<HTMLElement>(selector),
      (el) => {
        guideTo(el)
        if (requested?.id === id && requested.heading) {
          el.dispatchEvent(
            new CustomEvent('aibo:report-heading', { detail: { heading: requested.heading } })
          )
        }
      }
    )
  }, [focused?.id, active])
  const owner = (id?: string) => anchors.data?.find((a) => a.id === id)
  const chosen = owner(dialog)
  const latestReport =
    chosen &&
    cards.data
      ?.filter(
        (c) =>
          c.personal &&
          c.cardType === 'artifact' &&
          c.payload.artifactType === 'document' &&
          c.payload.workSessionId === chosen.id
      )
      .at(-1)
  const control = owner(focused?.anchorId)
  const board = space?.tabs[0]
  const divided = !!split && split === focused?.id
  const strip = useRef<HTMLDivElement>(null)
  const [closing, lock] = useState(false)
  // A tab or a session is being dragged over the panes, so they show the canvas for the moment.
  const [bringing, bring] = useState(false)
  useEffect(() => {
    if (!bringing) return
    const over = () => bring(false)
    for (const name of ['dragend', 'drop']) window.addEventListener(name, over)
    return () => {
      for (const name of ['dragend', 'drop']) window.removeEventListener(name, over)
    }
  }, [bringing])
  const drafts = useRef(new Map<string, TabDraft>())
  const [restored, markRestored] = useState(false)
  useEffect(() => {
    if (restored || !anchors.data || !focused) return
    markRestored(true)
    if (control?.status === 'waiting_approval') take(focused.id)
  }, [restored, anchors.data, focused, control])
  useEffect(() => {
    if (divided && control?.id)
      point({
        type: 'aibo:spotlight',
        tabId: 'board',
        projectId: p,
        blockId: control.id,
        durationMs: 2500
      })
  }, [divided, control?.id, p])
  useEvents((e) => {
    if ('projectId' in e && e.projectId !== p) return
    if ('areaId' in e && e.areaId && e.areaId !== areaId) return
    const threadChanged =
      (e.type === 'channel:changed' || e.type === 'channel:message') &&
      cards.data?.some(
        (c) =>
          c.payload.refType === 'thread' && (!c.payload.channelId || c.payload.channelId === e.channelId)
      )
    const issueChanged =
      e.type === 'issue:changed' &&
      cards.data?.some((c) => c.payload.refType === 'issue' && c.payload.refId === e.issueId)
    if (
      threadChanged ||
      issueChanged ||
      e.type === 'project:changed' ||
      e.type === 'board:changed' ||
      e.type === 'anchor:updated' ||
      e.type === 'aibo:insert_card'
    )
      cards.reload()
    if (e.type === 'anchor:updated' || (e.type === 'aibo:insert_card' && e.cardType === 'anchor'))
      anchors.reload()
    if (
      e.type === 'anchor:updated' &&
      e.anchorId === space?.tabs.find((t) => t.id === split)?.anchorId &&
      e.status !== 'waiting_approval'
    )
      take(undefined)
  })
  useEffect(() => {
    if (focused) setSight(focused.kind === 'board' && documentTitle ? documentTitle : focused.title)
    if (active) {
      if (focused?.kind === 'vm' && !focused.url) {
        strip.current
          ?.closest('.d-desk')
          ?.querySelector<HTMLInputElement>('.d-surface:not([hidden]) .d-browser input')
          ?.focus()
      }
    }
  }, [focused?.id, focused?.title, active, documentTitle])
  useEffect(() => {
    if (!target) seen.current = undefined
    if (!active || !space || !target || target === seen.current) return
    seen.current = target
    popup(undefined)
    const id = target.tabId === 'board' ? space.tabs[0].id : target.tabId
    const show = () => {
      tabs.select(id)
      if (target.type === 'anchor:takeover') take(id)
      else if (target.tabId === 'board') {
        point(target)
        cards.reload()
      }
    }
    const known = space.tabs.find((t) => t.id === id)
    if (
      target.type === 'aibo:spotlight' &&
      target.tabId !== 'board' &&
      (!known || known.kind === 'terminal' || target.startShell)
    ) {
      // The tab strip unmounts even on a brief visit to another area.
      const origin = strip.current
      run(() =>
        tabs.spotlightTab(
          target,
          () => seen.current === target && !!origin?.isConnected && !document.hidden
        )
      )
    } else if (known) show()
    else
      run(async () => {
        await tabs.wait()
        const next = await client.request<TabSpace>(scoped('/tabs'))
        if (!next.tabs.some((t) => t.id === id)) return notify(tr('That tab was closed.'))
        tabs.apply(next, true)
        show()
      })
  }, [target, active, space])
  useEffect(() => {
    if (
      !localReview ||
      !active ||
      focused?.kind !== 'web' ||
      target?.type !== 'aibo:spotlight' ||
      target.tabId !== focused.id ||
      focusedWeb.current === target
    )
      return
    focusedWeb.current = target
    const input = document.activeElement
    if ((input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) && input.value)
      return
    strip.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus()
  }, [active, focused, target])
  function offerUndo(before: TabSpace, closed: Tab[]) {
    if (!closed.length) return
    const edits = new Map<string, TabDraft>()
    for (const t of closed) {
      const edit = drafts.current.get(t.id)
      if (edit) edits.set(t.id, edit)
    }
    const summary =
      closed.length > 1
        ? tr('{count} {count/tab/tabs}', { count: closed.length })
        : tr('the tab “{title}”', { title: closed[0].title })
    notify(
      tr('Closed {summary}{note}', {
        summary,
        note: edits.size ? ' ' + tr(', with text you were typing') : ''
      }),
      () => {
        void tabs.restore(before, closed, drafts.current, edits)?.then(() => anchors.reload())
      }
    )
  }
  function closeMany(ids: string[]) {
    if (split && ids.includes(split)) {
      notify(tr('Hand back control before you close it.'))
      tabs.select(split)
      return
    }
    const before = tabs.snapshot()
    const closed = before?.tabs.filter((t, i) => i && ids.includes(t.id))
    if (!before || !closed?.length) return
    offerUndo(before, closed)
    tabs.close(closed.map((t) => t.id))
  }
  const close = (id: string) => closeMany([id])
  const openPlus = () => {
    const button = strip.current?.querySelector<HTMLElement>('.ts-plus')
    if (button) showPlus(button)
  }
  useEffect(() => {
    if (!active || !space) return
    function keys(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('dialog[open]') ||
        !(e.ctrlKey || e.metaKey)
      )
        return
      const key = e.key.toLowerCase(),
        list = space!.tabs
      if (
        e
          .composedPath()
          .some((el) => el instanceof HTMLElement && el.classList.contains('aibo-document')) &&
        !['w', 'tab'].includes(key)
      )
        return
      if (key === 't') add('web')
      else if (key === 'n' && e.shiftKey) openPlus()
      else if (key === 'w') close(space!.activeTabId)
      else if (key === 'tab')
        selectTab(list[(list.indexOf(focused!) + (e.shiftKey ? -1 : 1) + list.length) % list.length].id)
      else if (/^[1-9]$/.test(key) && list[Number(key) - 1]) selectTab(list[Number(key) - 1].id)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const closePlus = useCallback(() => showPlus(undefined), [])
  const onScreen = active && focused?.kind === 'terminal' ? focused.id : undefined
  useEffect(() => {
    if (!onScreen) return
    sessions.look(onScreen)
    return () => sessions.look(undefined)
  }, [onScreen, sessions.look])
  useEffect(() => {
    function closeTab(e: Event) {
      const { detail } = e as CustomEvent<CloseTab>
      if (detail.slot !== scopeKey(p, areaId) || !tabs.snapshot()?.tabs.some((t) => t.id === detail.id))
        return
      detail.done = true
      tabs.close([detail.id])
    }
    window.addEventListener('aibo:close-tab', closeTab)
    return () => window.removeEventListener('aibo:close-tab', closeTab)
  })
  const showAgain = useRef<(what: Reopened) => void>(undefined)
  useEffect(() => {
    if (!active || !reopened || !showAgain.current || handled.has(reopened)) return
    handled.add(reopened)
    showAgain.current(reopened)
  })
  if (!space || !board || !focused)
    return active ? <Status error={tabs.error} reload={tabs.retry} /> : null
  function hide() {
    popup(undefined)
  }
  function add(
    kind: 'web' | 'terminal' | 'vm',
    more: { anchorId?: string; launch?: AgentChoice; url?: string; title?: string; after?: string } = {}
  ) {
    hide()
    const { after, ...rest } = more
    const title = rest.title ?? (rest.url ? new URL(rest.url).hostname : names[kind])
    tabs.add(
      {
        kind,
        ...rest,
        title: title.slice(0, 200),
        ...(kind === 'terminal' && localReview ? { launch: rest.launch ?? { agent: 'shell' } } : {})
      },
      after
    )
  }
  const openPage = (url: string, after?: string) => {
    const safe = webUrl(url)
    if (safe) add('web', { url: safe, after })
  }
  const openFile = (path: string) => {
    const url = fileAddress(path)
    const known = tabs.snapshot()?.tabs.find((t) => t.kind === 'file' && t.url === url)
    if (known) tabs.select(known.id)
    else tabs.add({ kind: 'file', url, title: path.split(/[/\\]/).pop()!.slice(0, 200) })
  }
  // A session keeps its number, so its tab finds the same process or conversation again.
  const openSession = ({ id, agent, model, title }: SessionRef) => {
    if (tabs.snapshot()?.tabs.some((t) => t.id === id)) tabs.select(id)
    else
      tabs.add({ kind: 'terminal', title: title.slice(0, 200), launch: { agent, model } }, undefined, id)
  }
  showAgain.current = ({ url, page, path, session, out }) => {
    if (out) takeOut(out)
    else if (session) openSession(session)
    else if (page) {
      // The same number, so the tab goes on with the page that runs on the canvas.
      if (tabs.snapshot()?.tabs.some((t) => t.id === page.id)) tabs.select(page.id)
      else tabs.add({ kind: 'web', url: page.url, title: page.title }, undefined, page.id)
    } else if (url) openPage(url)
    else if (path) openFile(path)
  }
  // A window on the canvas can belong to another work folder of this project.
  function openWindow({ payload: d }: BoardCard) {
    const id = string(d.refId)
    const title = string(d.title)
    const known = sessions.list.find((s) => s.id === id)
    const what: Reopened =
      d.window === 'session'
        ? { session: known ?? { id, title, ...((d.launch as AgentChoice) ?? { agent: 'shell' }) } }
        : d.window === 'page'
          ? { page: { id, title, url: string(d.url) } }
          : { path: string(d.path) }
    const area = string(d.areaId) || 'main'
    if (area === areaId) showAgain.current!(what)
    else window.dispatchEvent(new CustomEvent('aibo:open', { detail: { ...what, areaId: area } }))
  }
  function takeOut(what: Carried, at?: Place) {
    tabs.select(space!.tabs[0].id)
    run(async () => {
      // Core has to know the tab before it can tell what the session in it is.
      await tabs.wait()
      const { id } = await client.request<{ id: string }>(scoped('/windows'), post({ ...what, ...at }))
      cards.reload()
      if (!at)
        point({
          type: 'aibo:spotlight',
          projectId: p,
          areaId,
          tabId: 'board',
          blockId: id,
          durationMs: 2500
        })
    })
  }
  // Making a document or adding a file happens on the board, where it will stay.
  function direct(type: BoardCommand['type']) {
    tabs.select(space!.tabs[0].id)
    order({ type })
  }
  function preview(c: BoardCard, anchorId?: string) {
    const d = c.payload
    hide()
    if (c.cardType === 'material' && d.documentId === c.id) {
      tabs.select(space!.tabs[0].id)
      openDocument({
        kind: 'document',
        id: c.id,
        projectId: p,
        mode: d.defaultMode === 'edgeless' ? 'edgeless' : 'page'
      })
      return
    }
    if (c.cardType === 'anchor') {
      const id = string(d.anchorId) || c.id
      if (!owner(id)) return notify(tr('Only the person who made the session can control it.'))
      popup(id)
      return
    }
    if (d.refType === 'window') return openWindow(c)
    if (d.refType === 'thread' || d.refType === 'issue') {
      if (!string(d.refId)) return notify(tr("Can't open the reference."))
      open(d.refType, string(d.refId), p)
      return
    }
    const url = webUrl(d.url)
    if (d.url && !url) return notify(tr("This address isn't allowed."))
    // A link from the conversation, the card and the review session all
    // refer to the same result. Keep the active owner's colour and close set.
    if (!url && c.personal && c.cardType === 'artifact' && typeof d.workSessionId === 'string') {
      const openReport = tabs
        .snapshot()
        ?.tabs.find(
          (t) => t.kind === 'file' && t.resourceId === c.id && (!anchorId || t.anchorId === anchorId)
        )
      if (openReport) return tabs.select(openReport.id)
      const session = owner(d.workSessionId)
      if (!anchorId && session?.status === 'active') anchorId = session.id
    }
    tabs.add({
      kind: url ? 'web' : 'file',
      url,
      resourceId: c.id,
      title: titleOf(c).slice(0, 200),
      anchorId
    })
  }
  function closeOwned(id: string) {
    if (closing) return
    lock(true)
    run(async () => {
      try {
        await tabs.wait()
        const before = tabs.snapshot()
        const next = await client.request<TabSpace>(scoped('/anchors/' + id + '/close-tabs'), post())
        if (before)
          offerUndo(
            before,
            before.tabs.filter((t) => t.anchorId === id)
          )
        tabs.apply(next)
        anchors.reload()
        hide()
      } finally {
        lock(false)
      }
    })
  }
  function finish(id: string) {
    run(async () => {
      await tabs.wait()
      await client.request(scoped('/anchors/' + id), updated('PATCH', { status: 'completed' }))
      anchors.reload()
      cards.reload()
      take(undefined)
    })
  }
  function takeover(a: SessionAnchor, tabId: string, release = false) {
    hide()
    run(
      async () => {
        await tabs.wait()
        await client.request(
          scoped('/anchors/' + a.id + (release ? '/return' : '/takeover')),
          post(release ? {} : { tabId })
        )
        take(release ? undefined : tabId)
        tabs.select(release ? board!.id : tabId)
        anchors.reload()
      },
      release ? tr('Handed back control.') : undefined
    )
  }
  const owned = space.tabs.filter((t) => chosen && t.anchorId === chosen.id)
  // An agent says what it is working on. That is a better name than its own.
  const titled = space.tabs.map((t) => {
    const s = t.kind === 'terminal' && sessions.list.find((s) => s.id === t.id)
    return s && (s.agent !== 'shell' || s.named) ? { ...t, title: s.title.slice(0, 200) } : t
  })
  return (
    <section className="d-desk" hidden={!active} inert={closing} data-project={p} data-area={areaId}>
      {active && (
        <div ref={strip}>
          <TabStrip
            tabs={titled}
            active={focused.id}
            testId={'tab-item-from-project-' + project.keyPrefix.toLowerCase()}
            colour={(t) => owner(t.anchorId)?.colorAccent}
            lit={(t) => !!t.anchorId && cardHover === t.anchorId}
            hand={handTab}
            select={selectTab}
            close={close}
            closeMany={closeMany}
            move={tabs.move}
            rename={(id, title) => {
              const session = sessions.list.find((s) => s.id === id)
              if (session) sessions.rename(session, title)
              tabs.patch(id, { title })
            }}
            hover={(t) => lightCard(t?.anchorId || null)}
            project={p}
            takeOut={writable ? takeOut : undefined}
            plus={(button) => showPlus(plus ? undefined : button)}
            end={
              <>
                {tabs.error != null && (
                  <button className="d-warning" onClick={tabs.retry}>
                    {tr('Try saving again')}
                  </button>
                )}
                {split && !divided && (
                  <button onClick={() => tabs.select(split)}>
                    <Columns2 />
                    {tr('In control')}
                  </button>
                )}
              </>
            }
          />
        </div>
      )}
      {active && plus && (
        <PlusMenu
          anchor={plus}
          tabs={titled}
          cards={cards.data ?? []}
          icon={(t) => <TabIcon tab={t} />}
          close={closePlus}
          create={{
            web: (url) => add('web', { url }),
            terminal: (launch, title) => add('terminal', { launch, title }),
            document: () => direct('document'),
            file: () => direct('file'),
            tab: selectTab,
            card: (c) => preview(c)
          }}
        />
      )}
      {control && (
        <div className="d-row d-toolbar d-control">
          <button
            title={tr('See how the session is going and its tabs')}
            onClick={() => popup(control.id)}
            style={{ color: control.colorAccent }}
          >
            <Sparkles />
            {control.title}
          </button>
          <small>{status[control.status]}</small>
          <span className="d-end" />
          {control.status === 'completed' ? (
            <button onClick={() => closeOwned(control.id)}>{tr('Close related tabs')}</button>
          ) : divided ? (
            <button className="d-primary" onClick={() => takeover(control, focused.id, true)}>
              <RotateCcw />
              {tr('Give control back')}
            </button>
          ) : (
            <>
              <button onClick={() => takeover(control, focused.id)} disabled={!!split}>
                <Columns2 />
                {tr('Take control')}
              </button>
              <button onClick={() => finish(control.id)}>
                <Check />
                {tr('Mark session done')}
              </button>
            </>
          )}
        </div>
      )}
      <div
        className={'d-panes' + (divided ? ' split' : '')}
        onDragOver={(e) => {
          if (!writable || !carried(e, p)) return
          e.preventDefault()
          bring(true)
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
            bring(false)
        }}
        onDrop={(e) => {
          // The canvas takes it at the place of the pointer. A document that covers it cannot.
          const what = !e.isDefaultPrevented() && writable && dropped(e, p)
          if (!what) return
          e.preventDefault()
          takeOut(what)
        }}
      >
        {space.tabs.map((t) => {
          // Whoever carries something over here is looking for the canvas.
          const shown = bringing ? t === board : focused.id === t.id || (divided && t === board)
          const patch = (value: Partial<Tab>) => tabs.patch(t.id, value)
          return (
            <div key={t.id} className="d-surface" hidden={!shown} role="tabpanel" aria-label={t.title}>
              <Part>
                {t.kind === 'board' ? (
                  cards.data ? (
                    <Board
                      areaId={areaId}
                      cards={cards.data}
                      p={p}
                      path={path}
                      active={active && shown}
                      reload={cards.reload}
                      open={preview}
                      highlight={tabHover || (divided ? control?.id : null) || null}
                      onHighlight={lightTab}
                      homeActivation={boardVisits + homeVisits}
                      documentTarget={opened}
                      documentTitle={setDocumentTitle}
                      closeOwned={closeOwned}
                      command={command}
                      openPage={openPage}
                      takeOut={writable ? takeOut : undefined}
                      spot={spot}
                      clear={() => point(undefined)}
                    />
                  ) : (
                    <Status {...cards} />
                  )
                ) : t.kind === 'file' && filePath(t.url) ? (
                  <SourceFile path={filePath(t.url)!} url={scoped('/source')} active={active && shown} />
                ) : t.kind === 'file' ? (
                  <Viewer
                    tab={t}
                    path={path}
                    board={cards}
                    patch={patch}
                    close={() => close(t.id)}
                    drafts={drafts.current}
                  />
                ) : t.kind === 'terminal' && localReview ? (
                  <LocalTerminal
                    tab={t}
                    p={p}
                    areaId={areaId}
                    active={active && shown && tabs.kept.has(t.id)}
                    openLink={(url) => openPage(url, t.id)}
                  />
                ) : t.kind === 'web' && localReview ? (
                  <LocalWeb
                    tab={t}
                    p={p}
                    areaId={areaId}
                    active={active && shown}
                    patch={patch}
                    openTab={(url) => openPage(url, t.id)}
                    takeOut={
                      writable
                        ? (url, title) => takeOut({ window: 'page', refId: t.id, url, title })
                        : undefined
                    }
                    requestId={
                      target?.type === 'aibo:spotlight' && target.tabId === t.id
                        ? target.requestId
                        : undefined
                    }
                  />
                ) : t.kind === 'terminal' ? (
                  <Terminal
                    path={path}
                    tab={t}
                    patch={patch}
                    active={active && shown}
                    drafts={drafts.current}
                  />
                ) : (
                  <Browser
                    areaId={areaId}
                    tab={t}
                    p={p}
                    path={path}
                    patch={patch}
                    wait={tabs.wait}
                    drafts={drafts.current}
                  />
                )}
              </Part>
            </div>
          )
        })}
      </div>
      {active && chosen && (
        <Dialog title={chosen.title} close={hide}>
          <div className="d-stack">
            {chosen && (
              <>
                <small>
                  <span style={{ color: chosen.colorAccent }}>{status[chosen.status]}</span>
                </small>
                <p>{chosen.goalPrompt}</p>
                {latestReport && (
                  <>
                    <button
                      onClick={() =>
                        preview(latestReport, chosen.status === 'active' ? chosen.id : undefined)
                      }
                    >
                      {tr('Open the latest result · {titleOf}', { titleOf: titleOf(latestReport) })}
                    </button>
                  </>
                )}
                {owned.map((t) => (
                  <div className="d-row" key={t.id}>
                    <button
                      onClick={() => {
                        tabs.select(t.id)
                        hide()
                      }}
                    >
                      {t.title}
                    </button>
                    {chosen.status === 'active' && !split && (
                      <button className="d-end" onClick={() => takeover(chosen, t.id)}>
                        {tr('Take control')}
                      </button>
                    )}
                  </div>
                ))}
                {chosen.status === 'completed' ? (
                  <button disabled={!owned.length} onClick={() => closeOwned(chosen.id)}>
                    {tr('Close related tabs')}
                  </button>
                ) : (
                  <button onClick={() => finish(chosen.id)}>{tr('Mark session done')}</button>
                )}
              </>
            )}
            {chosen.status === 'active' && (
              <div className="d-row">
                <button onClick={() => add('web', { anchorId: chosen.id })}>
                  <Globe />
                  {tr('Web browser')}
                </button>
                {writable && (
                  <button onClick={() => add('terminal', { anchorId: chosen.id })}>
                    <SquareTerminal />
                    {tr('Terminal')}
                  </button>
                )}
              </div>
            )}
            {chosen?.status === 'active' && cards.data?.some(assetTab) && (
              <>
                <small>{tr('To open in this session')}</small>
                {cards.data.filter(assetTab).map((c) => (
                  <button key={c.id} onClick={() => preview(c, chosen.id)}>
                    <FileText />
                    {titleOf(c)}
                    {c.cardType === 'artifact' && <small>{tr('Results of the work')}</small>}
                  </button>
                ))}
              </>
            )}
          </div>
        </Dialog>
      )}
    </section>
  )
}

function assetTab(c: BoardCard) {
  return (
    (c.cardType === 'material' || c.cardType === 'artifact') && !c.payload.url && !c.payload.documentId
  )
}
