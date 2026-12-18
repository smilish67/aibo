import { useEffect, useRef, useState } from 'react'
import { post, projectPath } from '@aibo/client'
import {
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
  active: boolean
  target?: Spotlight
  documentTarget?: DocumentTarget
  setSight: (title: string) => void
}

function useTabs(path: string) {
  const { client, notify } = useHost()
  const [space, set] = useState<TabSpace>()
  const latest = useRef<TabSpace | undefined>(undefined)
  const history = useRef<string[]>([])
  const queue = useRef(Promise.resolve())
  const [error, fail] = useState<unknown>()
  const [retry, reload] = useState(0)
  function apply(next: TabSpace) {
    latest.current = next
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
    client.request<TabSpace>(path + '/tabs').then(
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
  }, [path, retry])
  function persist(next: TabSpace) {
    if (next.tabs.length > 128) {
      notify('탭을 닫고 다시 시도하세요.')
      return
    }
    apply(next)
    queue.current = queue.current.then(async () => {
      try {
        await client.request(path + '/tabs', updated('PUT', next))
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
  function add(tab: Omit<Tab, 'id'>) {
    const s = latest.current!
    const match =
      tab.resourceId &&
      s.tabs.find(
        (t) => t.resourceId === tab.resourceId && t.kind === tab.kind && t.anchorId === tab.anchorId
      )
    if (match) return select(match.id)
    const id = crypto.randomUUID()
    persist({ ...s, activeTabId: id, tabs: [...s.tabs, { ...tab, id }] })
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
    error,
    apply,
    select,
    patch,
    add,
    close,
    restore,
    snapshot: () => latest.current,
    wait: () => queue.current,
    retry: () => (space ? persist(space) : reload((n) => n + 1))
  }
}

export function Desk({ active, project, target, setSight, documentTarget }: Props) {
  const { client, writable, notify, run, open, workspace } = useHost()
  const p = project.id,
    path = projectPath(workspace.id, p)
  const tabs = useTabs(path)
  const { space } = tabs
  const anchors = useResource<SessionAnchor[]>(path + '/anchors')
  const cards = useResource<BoardCard[]>(path + '/board')
  const [dialog, popup] = useState<string>()
  const [tabHover, lightCard] = useState<string | null>(null),
    [cardHover, lightTab] = useState<string | null>(null)
  const [split, take] = useState<string>()
  const [spot, point] = useState<Spotlight>()
  const seen = useRef<Spotlight | undefined>(undefined)
  const [opened, openDocument] = useState<DocumentTarget>()
  const [documentTitle, setDocumentTitle] = useState<string>()
  const handled = useRef<DocumentTarget | undefined>(undefined)
  useEffect(() => {
    if (!active || !space || !documentTarget || handled.current === documentTarget) return
    handled.current = documentTarget
    tabs.select(space.tabs[0].id)
    openDocument(documentTarget)
  }, [documentTarget, active, space])
  const focused = space?.tabs.find((t) => t.id === space.activeTabId)
  const owner = (id?: string) => anchors.data?.find((a) => a.id === id)
  const chosen = owner(dialog)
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
    else
      run(async () => {
        await tabs.wait()
        const next = await client.request<TabSpace>(path + '/tabs')
        if (!next.tabs.some((t) => t.id === id)) return notify('대상 탭이 닫혔습니다.')
        tabs.apply(next)
        show()
      })
  }, [target, active, space])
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
        tabs.select(
          list[(list.indexOf(focused!) + (e.shiftKey ? -1 : 1) + list.length) % list.length].id
        )
      else if (/^[1-9]$/.test(key) && list[Number(key) - 1]) tabs.select(list[Number(key) - 1].id)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  if (!space || !board || !focused)
    return active ? <Status error={tabs.error} reload={tabs.retry} /> : null
  const hide = () => popup(undefined)
  function add(kind: 'web' | 'terminal' | 'vm', anchorId?: string) {
    hide()
    tabs.add({ kind, title: kinds[kind][0], anchorId })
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
        const next = await client.request<TabSpace>(path + '/anchors/' + id + '/close-tabs', post())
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
      await client.request(path + '/anchors/' + id, updated('PATCH', { status: 'completed' }))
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
          path + '/anchors/' + a.id + (release ? '/return' : '/takeover'),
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
  const options = (['web', 'terminal', 'vm'] as const).map((k) => {
    const [name, Icon] = kinds[k]
    return (
      <button key={k} disabled={k === 'terminal' && !writable} onClick={() => add(k, chosen?.id)}>
        <Icon />
        {name}
      </button>
    )
  })
  return (
    <section className="d-desk" hidden={!active} inert={closing} data-project={p}>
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
                    onClick={() => tabs.select(t.id)}
                    onFocus={() => lightCard(t.anchorId || null)}
                    onBlur={() => lightCard(null)}
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                      const list = space.tabs
                      const index =
                        (list.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length
                      tabs.select(list[index].id)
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
                    cards={cards.data}
                    p={p}
                    path={path}
                    active={active && shown}
                    reload={cards.reload}
                    open={preview}
                    highlight={tabHover || (divided ? control?.id : null) || null}
                    onHighlight={lightTab}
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
              <>
                {localReview ? (
                  <small>
                    로컬 검토판에서는 보드의 파일과 메모를 열 수 있습니다. 웹·터미널·VM은 별도 서버가
                    필요합니다.
                  </small>
                ) : (
                  <>
                    <small>{chosen ? '세션 탭 열기' : '자유 탭'}</small>
                    <div className="d-row">{options}</div>
                  </>
                )}
                <small>파일 / 미디어 뷰어</small>
                {cards.data
                  ?.filter((c) => c.cardType === 'material' || c.cardType === 'artifact')
                  .filter((c) => !c.payload.url)
                  .map((c) => (
                    <button key={c.id} onClick={() => preview(c, chosen?.id)}>
                      <FileText />
                      {titleOf(c)}
                    </button>
                  ))}
                <button
                  onClick={() => {
                    tabs.select(board.id)
                    hide()
                  }}
                >
                  보드에서 자료 추가
                </button>
              </>
            )}
            {!chosen &&
              anchors.data?.map((a) => (
                <button key={a.id} onClick={() => popup(a.id)}>
                  <Sparkles style={{ color: a.colorAccent }} />
                  {a.title}
                  <small>{status[a.status]}</small>
                </button>
              ))}
          </div>
        </Dialog>
      )}
    </section>
  )
}
