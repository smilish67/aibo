import { useEffect, useRef, useState } from 'react'
import { post, projectPath } from '@aibo/client'
import {
  type AgentChoice,
  type BoardCard,
  type Project,
  type SessionAnchor,
  type Tab,
  type TabSpace
} from '@aibo/protocol'
import {
  Check,
  Columns2,
  FileText,
  Globe,
  LayoutGrid,
  Monitor,
  Plus,
  RotateCcw,
  Sparkles,
  SquareTerminal,
  X
} from 'lucide-react'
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
import { Board } from './board'
import { LocalWeb } from './local-web'
import { LocalTerminal } from './local-terminal'
import { useAreas, scopePath } from './areas'
import { usePC, AgentPicker, agentLabel, modelLabel, defaultSession } from './machine'
import { guideTo, whenVisible, type ReportTarget } from './guidance'
import type { DocumentTarget } from './links'
import { Browser, Viewer, Terminal, type TabDraft } from './surfaces'

const kinds = {
  board: ['보드', LayoutGrid],
  web: ['웹 브라우저', Globe],
  file: ['파일 / 미디어', FileText],
  terminal: ['터미널', SquareTerminal],
  vm: ['원격 VM', Monitor]
} as const
const status = {
  active: '진행 중',
  waiting_approval: '승인 대기',
  waiting_2fa: '인증 대기',
  completed: '완료',
  archived: '보관됨'
}
type Props = {
  project: Project
  areaId: string
  active: boolean
  homeVisits: number
  target?: Spotlight
  documentTarget?: DocumentTarget
  reportTarget?: ReportTarget
  setSight: (title: string) => void
}

function useTabs(path: string, areaId: string) {
  const endpoint = scopePath(path + '/tabs', areaId)
  // Only a just-requested and successfully persisted terminal may start.
  // Restoring layout or undoing a close never runs a command.
  const [launch, setLaunch] = useState<Set<string>>(new Set())
  const { client, notify } = useHost()
  const [space, set] = useState<TabSpace>()
  const latest = useRef<TabSpace | undefined>(undefined)
  const history = useRef<string[]>([])
  const queue = useRef(Promise.resolve())
  const unsaved = useRef(false)
  const [error, fail] = useState<unknown>()
  const [retry, reload] = useState(0)
  function apply(next: TabSpace) {
    latest.current = next
    setLaunch((ids) =>
      ids.size ? new Set([...ids].filter((id) => next.tabs.some((t) => t.id === id))) : ids
    )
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
        if (alive) apply(next)
      },
      (e) => {
        if (alive) fail(e)
      }
    )
    return () => {
      alive = false
    }
  }, [endpoint, retry])
  function persist(next: TabSpace, start?: string) {
    if (next.tabs.length > 128) {
      notify('탭을 닫고 다시 시도하세요.')
      return
    }
    apply(next)
    unsaved.current = true
    queue.current = queue.current.then(async () => {
      try {
        await client.request(endpoint, updated('PUT', next))
        if (latest.current === next) unsaved.current = false
        if (start && latest.current?.tabs.some((t) => t.id === start))
          setLaunch((ids) => new Set([...ids, start]))
        fail(undefined)
      } catch (e) {
        fail(e)
        notify('탭 저장 실패 · ' + failure(e))
      }
    })
  }
  function select(id: string) {
    const s = latest.current!
    if (id !== s.activeTabId && s.tabs.some((t) => t.id === id)) persist({ ...s, activeTabId: id })
  }
  async function spotlightWeb(id: string, current: () => boolean) {
    // Read the new tab before an older queued PUT can replace the server layout.
    // If local writes overlap, append only this target and save after those writes.
    const before = latest.current!
    const pending = unsaved.current
    const remote = await client.request<TabSpace>(endpoint)
    if (!current()) return
    const web = remote.tabs.find((t) => t.id === id && t.kind === 'web' && !t.anchorId)
    if (!web) return notify('대상 탭이 닫혔습니다.')
    const local = latest.current!
    if (!pending && local === before) {
      apply(remote)
      select(id)
      return
    }
    const match = local.tabs.find(
      (t) => t.id === id || (t.kind === 'web' && !t.anchorId && t.url === web.url)
    )
    persist({
      ...local,
      tabs: match ? local.tabs : [...local.tabs, web],
      activeTabId: local.activeTabId === before.activeTabId ? (match?.id ?? id) : local.activeTabId
    })
  }
  function add(tab: Omit<Tab, 'id'>) {
    const s = latest.current!
    const match =
      tab.resourceId &&
      s.tabs.find(
        (t) => t.resourceId === tab.resourceId && t.kind === tab.kind && t.anchorId === tab.anchorId
      )
    if (match) return select(match.id)
    const id = crypto.randomUUID()
    persist(
      { ...s, activeTabId: id, tabs: [...s.tabs, { ...tab, id }] },
      tab.kind === 'terminal' && localReview ? id : undefined
    )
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
    if (tabs.length + restored.length > 128) return notify('탭을 닫고 다시 시도하세요.')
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
  function close(id: string) {
    const s = latest.current!
    if (id === s.tabs[0].id) return
    const next =
      id === s.activeTabId
        ? pickNextActiveTab(
            s.tabs.map((t) => t.id),
            history.current,
            id
          )
        : s.activeTabId
    persist({ ...s, activeTabId: next || s.tabs[0].id, tabs: s.tabs.filter((t) => t.id !== id) })
  }
  return {
    space,
    launch,
    error,
    apply,
    select,
    spotlightWeb,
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
  reportTarget
}: Props) {
  const { client, writable, notify, run, open, workspace, forgetRefs } = useHost()
  const p = project.id,
    path = projectPath(workspace.id, p)
  const scoped = (part: string) => scopePath(path + part, areaId)
  const tabs = useTabs(path, areaId)
  const { space } = tabs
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
  const lastVisit = useRef(0)
  useEffect(() => {
    if (!active || !space || lastVisit.current === homeVisits) return
    lastVisit.current = homeVisits
    point(undefined)
    tabs.select(space.tabs[0].id)
  }, [active, space, homeVisits])
  function selectTab(id: string) {
    if (space?.tabs[0].id === id) {
      point(undefined)
      visitBoard((n) => n + 1)
    }
    tabs.select(id)
  }
  const [documentTitle, setDocumentTitle] = useState<string>()
  useEffect(() => {
    if (!active || !space || !documentTarget || handledLinks.has(documentTarget)) return
    handledLinks.add(documentTarget)
    tabs.select(space.tabs[0].id)
    openDocument(documentTarget)
  }, [documentTarget, active, space])
  useEffect(() => {
    if (!active || !space || !reportTarget || handledLinks.has(reportTarget)) return
    const c = cards.data?.find((c) => c.id === reportTarget.id && c.cardType === 'artifact')
    if (!c) {
      const timeout = setTimeout(() => {
        handledLinks.add(reportTarget)
        notify('이 결과를 찾을 수 없습니다. 홈의 휴지통과 접근 권한을 확인하세요.')
      }, 2200)
      return () => clearTimeout(timeout)
    }
    handledLinks.add(reportTarget)
    preview(c)
  }, [active, space, reportTarget, cards.data])
  const focused = space?.tabs.find((t) => t.id === space.activeTabId)
  useEffect(() => {
    if (!active || !focused?.resourceId || focused.kind !== 'file') return
    const id = focused.resourceId
    const selector =
      '.d-desk:not([hidden]) .d-surface:not([hidden]) article[data-report="' + CSS.escape(id) + '"]'
    return whenVisible(
      () => document.querySelector<HTMLElement>(selector),
      (el) => {
        guideTo(el)
        if (reportTarget?.id === id && reportTarget.heading) {
          el.dispatchEvent(
            new CustomEvent('aibo:report-heading', { detail: { heading: reportTarget.heading } })
          )
        }
      }
    )
  }, [focused?.id, active, reportTarget])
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
  const modal = dialog === 'plus' || chosen
  const [closing, lock] = useState(false)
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
      strip.current
        ?.querySelector('[aria-selected=true]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      if (focused && (focused.kind === 'vm' || focused.kind === 'web') && !focused.url) {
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
    if (space.tabs.some((t) => t.id === id)) show()
    else if (localReview && target.type === 'aibo:spotlight' && target.tabId !== 'board')
      run(() => tabs.spotlightWeb(id, () => seen.current === target && !!strip.current))
    else
      run(async () => {
        await tabs.wait()
        const next = await client.request<TabSpace>(scoped('/tabs'))
        if (!next.tabs.some((t) => t.id === id)) return notify('대상 탭이 닫혔습니다.')
        tabs.apply(next)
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
    const summary = closed.length > 1 ? '탭 ' + closed.length + '개' : '‘' + closed[0].title + '’ 탭'
    notify(summary + ' 닫음' + (edits.size ? ' · 입력 중이던 내용 포함' : ''), () => {
      void tabs.restore(before, closed, drafts.current, edits)?.then(() => anchors.reload())
    })
  }
  function close(id: string) {
    if (split === id) {
      notify('제어권을 반환한 뒤 닫으세요.')
      tabs.select(id)
      return
    }
    const before = tabs.snapshot()
    if (!before || before.tabs[0].id === id) return
    offerUndo(
      before,
      before.tabs.filter((t) => t.id === id)
    )
    tabs.close(id)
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
      if (key === 't') popup('plus')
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
  if (!space || !board || !focused)
    return active ? <Status error={tabs.error} reload={tabs.retry} /> : null
  const hide = () => popup(undefined)
  function add(kind: 'web' | 'terminal' | 'vm', anchorId?: string, launch?: AgentChoice) {
    hide()
    const title =
      launch && launch.agent !== 'shell'
        ? [agentLabel(launch.agent), modelLabel(launch.model)].filter(Boolean).join(' · ')
        : kinds[kind][0]
    tabs.add({ kind, title, anchorId, launch })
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
      if (!owner(id)) return notify('세션을 만든 사용자만 제어할 수 있습니다.')
      popup(id)
      return
    }
    if (d.refType === 'thread' || d.refType === 'issue') {
      if (!string(d.refId)) return notify('참조를 열 수 없습니다.')
      open(d.refType, string(d.refId), p)
      return
    }
    const url = webUrl(d.url)
    if (d.url && !url) return notify('허용되지 않은 주소입니다.')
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
      release ? '제어권을 반환했습니다.' : undefined
    )
  }
  const owned = space.tabs.filter((t) => chosen && t.anchorId === chosen.id)
  return (
    <section className="d-desk" hidden={!active} inert={closing} data-project={p} data-area={areaId}>
      {active && (
        <div className="d-tabs d-row">
          <div
            role="tablist"
            data-testid="project-tab-bar"
            ref={strip}
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
            }}
          >
            {space.tabs.map((t) => {
              const Icon = kinds[t.kind][1],
                a = owner(t.anchorId)
              return (
                <div
                  className={'d-tab' + (a && cardHover === a.id ? ' lit' : '')}
                  data-testid={'tab-item-from-project-' + project.keyPrefix.toLowerCase()}
                  key={t.id}
                  style={{ borderTopColor: a?.colorAccent }}
                  onPointerEnter={() => lightCard(t.anchorId || null)}
                  onPointerLeave={() => lightCard(null)}
                  onAuxClick={(e) => {
                    if (e.button === 1) close(t.id)
                  }}
                >
                  <button
                    role="tab"
                    aria-selected={focused.id === t.id}
                    title={t.title}
                    onClick={() => selectTab(t.id)}
                    onFocus={() => lightCard(t.anchorId || null)}
                    onBlur={() => lightCard(null)}
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                      const list = space.tabs
                      const index =
                        (list.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length
                      selectTab(list[index].id)
                      ;(
                        strip.current?.querySelectorAll('button[role=tab]')[index] as HTMLButtonElement
                      )?.focus()
                    }}
                  >
                    <Icon style={{ color: a?.colorAccent }} />
                    <span className="d-truncate">{t.title}</span>
                  </button>
                  {t.kind !== 'board' && (
                    <button title={t.title + ' 닫기'} onClick={() => close(t.id)}>
                      <X />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          <button title="새 탭" onClick={() => popup('plus')}>
            <Plus />
          </button>
          {tabs.error != null && (
            <button className="d-warning" onClick={tabs.retry}>
              저장 재시도
            </button>
          )}
          {split && !divided && (
            <button onClick={() => tabs.select(split)}>
              <Columns2 />
              제어 중
            </button>
          )}
        </div>
      )}
      {control && (
        <div className="d-row d-toolbar d-control">
          <button onClick={() => popup(control.id)} style={{ color: control.colorAccent }}>
            <Sparkles />
            {control.title}
          </button>
          <small>{status[control.status]}</small>
          <span className="d-end" />
          {control.status === 'completed' ? (
            <button onClick={() => closeOwned(control.id)}>관련 탭 닫기</button>
          ) : divided ? (
            <button className="d-primary" onClick={() => takeover(control, focused.id, true)}>
              <RotateCcw />
              제어권 반환
            </button>
          ) : (
            <>
              <button onClick={() => takeover(control, focused.id)} disabled={!!split}>
                <Columns2 />
                제어권 인수
              </button>
              <button onClick={() => finish(control.id)}>
                <Check />
                세션 완료
              </button>
            </>
          )}
        </div>
      )}
      <div className={'d-panes' + (divided ? ' split' : '')}>
        {space.tabs.map((t) => {
          const shown = focused.id === t.id || (divided && t === board)
          const patch = (value: Partial<Tab>) => tabs.patch(t.id, value)
          return (
            <div key={t.id} className="d-surface" hidden={!shown} role="tabpanel" aria-label={t.title}>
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
                    spot={spot}
                    clear={() => point(undefined)}
                  />
                ) : (
                  <Status {...cards} />
                )
              ) : t.kind === 'file' ? (
                <Viewer
                  tab={t}
                  path={path}
                  card={cards.data?.find((c) => c.id === t.resourceId)}
                  patch={patch}
                  refresh={cards.reload}
                  drafts={drafts.current}
                />
              ) : t.kind === 'terminal' && localReview ? (
                <LocalTerminal
                  tab={t}
                  p={p}
                  areaId={areaId}
                  active={active && shown}
                  autoStart={tabs.launch.has(t.id)}
                />
              ) : t.kind === 'web' && localReview ? (
                <LocalWeb
                  tab={t}
                  p={p}
                  active={active && shown}
                  patch={patch}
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
            </div>
          )
        })}
      </div>
      {active && modal && (
        <Dialog title={chosen?.title || '새 탭'} close={hide}>
          <div className="d-stack">
            {chosen && (
              <>
                <small style={{ color: chosen.colorAccent }}>{status[chosen.status]}</small>
                <p>{chosen.goalPrompt}</p>
                {latestReport && (
                  <button
                    onClick={() =>
                      preview(latestReport, chosen.status === 'active' ? chosen.id : undefined)
                    }
                  >
                    최근 결과 열기 · {titleOf(latestReport)}
                  </button>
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
                        제어권 인수
                      </button>
                    )}
                  </div>
                ))}
                {chosen.status === 'completed' ? (
                  <button disabled={!owned.length} onClick={() => closeOwned(chosen.id)}>
                    관련 탭 닫기
                  </button>
                ) : (
                  <button onClick={() => finish(chosen.id)}>세션 완료</button>
                )}
              </>
            )}
            {(!chosen || chosen.status === 'active') && (
              <NewTab key={dialog} chosen={chosen} anchors={anchors.data ?? []} add={add} />
            )}
            {chosen?.status === 'active' && cards.data?.some(assetTab) && (
              <>
                <small>이 세션에서 열 자료</small>
                {cards.data.filter(assetTab).map((c) => (
                  <button key={c.id} onClick={() => preview(c, chosen.id)}>
                    <FileText />
                    {titleOf(c)}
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
function NewTab({
  chosen,
  anchors,
  add
}: {
  chosen?: SessionAnchor
  anchors: SessionAnchor[]
  add: (kind: 'web' | 'terminal' | 'vm', anchorId?: string, launch?: AgentChoice) => void
}) {
  const { writable } = useHost()
  const { current } = useAreas()
  const { status, pending } = usePC()
  const [id, set] = useState(chosen?.id ?? '')
  const available = anchors.filter((a) => a.status === 'active')
  const anchor = available.find((a) => a.id === id)
  const machine = status?.machines.find((h) => h.id === current.host)
  const [choice, pick] = useState<AgentChoice>()
  const session =
    choice ??
    (current.host === status?.settings.preferredHost ? status.settings.session : defaultSession(machine))
  const ready = session.agent !== 'shell' && machine?.agents.includes(session.agent)
  const canRun = writable && (!localReview || !!current.folder)
  return (
    <div className="d-stack pc-new">
      {!chosen && available.length > 0 && (
        <label>
          세션 앵커 (선택)
          <select
            value={anchor?.id ?? ''}
            onChange={(e) => set(e.target.value)}
            style={{ borderLeftColor: anchor?.colorAccent }}
          >
            <option value="">독립 탭</option>
            {available.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="pc-options">
        <button onClick={() => add('web', anchor?.id)}>
          <Globe />웹 브라우저
        </button>
        <button
          disabled={!canRun}
          onClick={() => add('terminal', anchor?.id, localReview ? { agent: 'shell' } : undefined)}
        >
          <SquareTerminal />
          터미널
        </button>
        {!localReview && (
          <button onClick={() => add('vm', anchor?.id)}>
            <Monitor />
            원격 VM
          </button>
        )}
      </div>
      {localReview && writable && (
        <>
          <div className="pc-location">
            <b>
              {machine?.name ?? '이 PC'} · {current.name}
            </b>
            <small className="d-truncate" title={current.folder ?? ''}>
              {current.folder ??
                (pending ? '폴더 준비 중…' : '이 PC의 첫 계정에서 터미널을 사용할 수 있습니다.')}
            </small>
          </div>
          {!!machine?.agents.length && (
            <form
              className="d-stack"
              onSubmit={(e) => {
                e.preventDefault()
                if (canRun && ready) add('terminal', anchor?.id, session)
              }}
            >
              <AgentPicker
                host={current.host}
                selected={session}
                change={pick}
                label="이 탭의 에이전트"
                agentOnly
              />
              <button className="d-primary" disabled={!canRun || !ready} type="submit">
                <SquareTerminal />
                에이전트 터미널 열기
              </button>
            </form>
          )}
          {machine && !machine.agents.length && (
            <small>설치 후 아이보 설정에서 에이전트를 다시 찾을 수 있습니다.</small>
          )}
        </>
      )}
    </div>
  )
}
