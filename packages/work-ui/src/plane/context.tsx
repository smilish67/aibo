import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { Id } from '@aibo/protocol'
import { useDraftBook } from './drafts.ts'
import { base, write, type Props } from '../shared.tsx'
import { useIssueRows } from './rows.ts'
import {
  defaults,
  options,
  useStored,
  type Catalog,
  type Config,
  type Editor,
  type Row,
  type Patch,
  type View
} from './model.ts'

export type Transfer = { file: File; id?: string; failed?: boolean }
type Prefs = {
  emptyGroups?: Partial<Record<Config['layout'], boolean>>
  config: Config
  selected?: string
  modified?: boolean
  privateViews: View[]
}
export function useController(
  p: Props,
  catalog: Catalog,
  scope: string,
  setScope: (id: string) => void,
  refresh: () => void
) {
  const { client } = p
  const path = base(p),
    project =
      scope || catalog.projects.find((x) => x.id === p.currentProjectId)?.id || catalog.projects[0]?.id
  const library = (id: string) => catalog.libraries.find((l) => l.id === id)!
  const lib = library(project)
  const storage = 'aibo.plane.v2.' + JSON.stringify([p.userId, p.workspaceId, scope]) + '.'
  const [prefs, setPrefs] = useStored<Prefs>(storage + 'prefs', {
    // A phone has a list of its own. Whoever comes here from it wants to see the board.
    config: p.compact ? { ...defaults, layout: 'kanban', group: 'state', empty: false } : defaults,
    privateViews: []
  })
  const [version, reloadRows] = useState(0)
  const [editor, edit] = useState<Editor>()
  // Hold retries across peek navigation, never in browser storage.
  const [transfers, setTransfers] = useState(new Map<string, Transfer>())
  function setTransfer(issueId: string, value?: Transfer) {
    setTransfers((current) => {
      const next = new Map(current)
      if (value) next.set(issueId, value)
      else next.delete(issueId)
      return next
    })
  }
  const [manage, setManage] = useState<'catalog' | 'settings' | 'project' | 'newProject'>()
  const [trashProject, setTrashProject] = useState<string>()
  const [lastTrash, rememberTrash] = useStored(storage + 'lastTrashProject', '')
  function openTrash() {
    const target = !scope && catalog.projects.some((p) => p.id === lastTrash) ? lastTrash : project
    setError('')
    setTrashProject(target)
  }
  const pending = useRef(new Set<string>())
  const [moving, setMoving] = useState(new Set<string>())
  const activeId = useRef<string | undefined>(undefined)
  const [selected, select] = useState<string>()
  useEffect(() => {
    activeId.current = selected
    return () => {
      activeId.current = undefined
    }
  }, [selected])
  const [mode, setMode] = useStored<'side-peek' | 'modal' | 'full-screen'>(storage + 'peek', 'side-peek')
  const [full, setFull] = useState(false)
  const [intake, setIntake] = useState(false)
  const [error, setError] = useState('')
  const [success, message] = useState('')
  const [undo, setUndo] = useState<{ run: () => void }>()
  function notify(text: string, reverse?: () => void) {
    message(text)
    if (reverse) setCreated(undefined)
    setUndo(reverse ? { run: reverse } : undefined)
  }
  const [created, setCreated] = useState<Row>()
  function toast(row?: Row) {
    if (row) {
      notify('')
      data.commit(row.id, row, true)
    }
    setCreated(row)
  }
  const [palette, setPalette] = useState(false)
  const [picker, pick] = useState<'state' | 'priority' | 'assignee'>()
  const [saveView, setSaveView] = useState<'create' | 'update'>()
  const book = useDraftBook(catalog, p.workspaceId, notify, setError)
  const root = useRef<HTMLElement>(null)
  const lastFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = root.current!
    function resize() {
      const rect = el.getBoundingClientRect()
      el.style.setProperty('--pl-left', rect.left + 'px')
      el.style.setProperty('--pl-right', innerWidth - rect.right + 'px')
      el.style.setProperty('--pl-top', rect.top + 'px')
      el.style.setProperty('--pl-bottom', innerHeight - rect.bottom + 'px')
      el.toggleAttribute('data-compact-height', rect.height < 510)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    window.addEventListener('resize', resize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
    }
  }, [])
  const canWrite = catalog.role !== 'guest'
  const admin = catalog.role === 'owner'
  const reload = () => reloadRows((v) => v + 1)
  const data = useIssueRows(client, path + '/issues' + (scope ? '?projectId=' + scope : ''), version)
  const all = useMemo(() => {
    const ids = new Set(catalog.libraries.map((l) => l.id))
    return data.data?.filter((r) => ids.has(r.projectId) && !moving.has(r.id)) ?? []
  }, [data.data, catalog, moving])
  const index = useMemo(() => new Map(all.map((r) => [r.id, r])), [all])
  const children = useMemo(() => {
    const result = new Map<string, Row[]>()
    for (const row of all)
      if (row.parentId && !row.archivedAt) {
        const list = result.get(row.parentId) ?? []
        list.push(row)
        result.set(row.parentId, list)
      }
    return result
  }, [all])
  const views = [...prefs.privateViews, ...(scope ? (lib?.views ?? []) : [])]
  const active = views.find((v) => v.id === prefs.selected)
  const locked = !!active?.locked
  const config = active && (locked || !prefs.modified) ? active.config : prefs.config
  const enabled = (key: string) =>
    key === 'cycle'
      ? catalog.libraries.some((l) => l.settings.cycles)
      : key === 'module'
        ? catalog.libraries.some((l) => l.settings.modules)
        : true
  const group =
    enabled(config.group) && config.group ? config.group : config.layout === 'kanban' ? 'state' : ''
  const subGroup = config.subGroup !== group && enabled(config.subGroup) ? config.subGroup : ''
  const view: Config = {
    ...config,
    group,
    subGroup,
    properties: config.properties.filter(enabled),
    filters: Object.fromEntries(
      Object.entries(config.filters).filter(([k]) => enabled(k))
    ) as Config['filters']
  }
  function configure(change: Partial<Config>) {
    if (locked) return
    const emptyGroups = { ...prefs.emptyGroups, [view.layout]: change.empty ?? view.empty }
    const layout = change.layout ?? view.layout
    const empty = emptyGroups[layout] ?? (layout === 'kanban' && !p.compact)
    setPrefs({ ...prefs, emptyGroups, modified: true, config: { ...view, ...change, empty } })
  }
  const opt = useMemo(() => options(catalog), [catalog])
  const rows = useMemo(() => opt.apply(all, view), [all, opt, config])
  const row = selected ? index.get(selected) : undefined
  function focusDetail(id: string, node: HTMLElement | null) {
    // On rollback the selected issue is unchanged. Keep a newer keyboard
    // destination, including the companion composer outside this panel.
    if (activeId.current !== id || document.activeElement === document.body)
      node?.focus({ preventScroll: true })
  }
  function close() {
    const id = selected
    if (id) p.onFocusChange?.()
    select(undefined)
    setFull(false)
    requestAnimationFrame(() => {
      if (
        !root.current ||
        (document.activeElement !== document.body && !root.current.contains(document.activeElement))
      )
        return
      const fallback = root.current?.querySelector<HTMLElement>('[data-issue="' + id + '"] .aw-open')
      const previous = lastFocus.current
      ;(previous?.isConnected && previous !== document.body ? previous : fallback)?.focus({
        preventScroll: true
      })
    })
  }
  function open(id: string, asPage = false, source?: HTMLElement | null) {
    if (!selected)
      lastFocus.current =
        source?.closest<HTMLElement>('td') ?? source ?? (document.activeElement as HTMLElement)
    if (id !== selected) p.onFocusChange?.(id)
    select(id)
    setFull(asPage)
    pick(undefined)
  }
  useEffect(() => {
    if (p.focusId && (!scope || index.has(p.focusId))) {
      select(p.focusId)
      setFull(false)
    }
  }, [p.focusId, !!data.data])
  useEffect(
    () =>
      client.subscribe((event) => {
        if (event.type === 'issue:changed' && (!scope || event.projectId === scope)) reload()
        if (
          (event as { type: string }).type === 'project:changed' ||
          event.type === 'ws:ready' ||
          event.type === 'auth:notice'
        ) {
          refresh()
          reload()
        }
      }),
    [client, scope, refresh]
  )
  useEffect(() => {
    if (!success && !created) return
    const id = setTimeout(
      () => {
        notify('')
        toast(undefined)
      },
      created || undo ? 7500 : 3500
    )
    return () => clearTimeout(id)
  }, [success, created, undo])
  function failure(e: unknown) {
    const code = (e as { code?: string })?.code
    setError(
      (
        {
          edit_conflict: '다른 변경이 먼저 저장됐어요. 기존 내용을 확인해 주세요.',
          login_changed: '다시 로그인한 후 변경 내용을 확인하세요.',
          trash_not_found: '이미 이동했거나 접근할 수 없는 항목이에요.',
          trash_name_conflict: '같은 이름의 항목이 있어요. 기존 항목의 이름을 바꾼 다음 복원하세요.',
          related_limit: '휴지통에 있는 연결을 포함해 최대 64개까지 연결할 수 있어요.',
          circular_parent: '하위 이슈를 상위 이슈로 지정할 수 없어요.',
          invalid_range: '날짜 범위를 확인하세요.',
          invalid_reference: '같은 프로젝트의 항목만 연결할 수 있어요.',
          key_taken: '이미 사용 중인 식별자예요.',
          owner_only: '관리자만 처리할 수 있어요.',
          issue_archived: '보관된 이슈는 복원 후 편집하세요.',
          already_reviewed: '이미 처리된 접수 건이에요.'
        } as Record<string, string>
      )[code ?? ''] ?? '저장하지 못했어요. 입력 내용과 권한, 연결을 확인하세요.'
    )
    if (
      ['forbidden', 'unauthorized', 'unauthenticated', 'not_found', 'project_not_found'].includes(
        code ?? ''
      )
    ) {
      refresh()
      reload()
    }
  }
  async function run(job: () => Promise<void>, clearError = true) {
    if (clearError) setError('')
    try {
      await job()
      return true
    } catch (e) {
      failure(e)
      return false
    }
  }
  async function mutateTrash(key: string, job: () => Promise<void>) {
    if (!canWrite || pending.current.has(key)) return false
    pending.current.add(key)
    setMoving(new Set(pending.current))
    try {
      return await run(async () => {
        notify('')
        toast(undefined)
        try {
          await job()
        } catch (error) {
          if ((error as { status?: number }).status === 404) {
            throw Object.assign(new Error('trash_not_found'), { code: 'trash_not_found' })
          }
          throw error
        } finally {
          reload()
          refresh()
        }
      })
    } finally {
      pending.current.delete(key)
      setMoving(new Set(pending.current))
    }
  }
  function restore(projectId: string, trashId: string) {
    return mutateTrash(trashId, async () => {
      const result = await write<{ skipped: number }>(
        client,
        path + '/projects/' + projectId + '/trash/' + trashId + '/restore',
        {}
      )
      notify(
        result.skipped
          ? '복원했어요. 이후 변경된 연결 ' + result.skipped + '건은 제외했어요.'
          : '복원했어요.'
      )
    })
  }
  function remove(
    projectId: string,
    kind: 'issues' | 'cycles' | 'modules' | 'labels',
    id: string,
    label: string
  ) {
    return mutateTrash(id, async () => {
      const url =
        kind === 'issues'
          ? path + '/issues/' + id
          : path + '/projects/' + projectId + '/' + kind + '/' + id
      const result = await client.request<{ id: string; trashId: string }>(url, { method: 'DELETE' })
      if (result.id !== id || !Id.safeParse(result.trashId).success)
        throw Error('invalid_trash_response')
      rememberTrash(projectId)
      if (kind === 'issues') {
        data.commit(id)
        if (activeId.current === id) close()
      }
      notify(
        (label.length > 34 ? label.slice(0, 34) + '…' : label) + ' 삭제됨',
        () => void restore(projectId, result.trashId)
      )
    })
  }
  // A frame can run before React commits the rolled-back row. Restore the
  // keyboard position only on commit, and never displace a newer user focus.
  const [rollbackFocus, setRollbackFocus] = useState<string>()
  useLayoutEffect(() => {
    if (!rollbackFocus || moving.has(rollbackFocus)) return
    setRollbackFocus(undefined)
    if (document.activeElement === document.body)
      root.current?.querySelector<HTMLElement>('[data-issue="' + rollbackFocus + '"] .aw-open')?.focus()
  }, [rollbackFocus, moving])
  async function removeIssue(r: Row) {
    if (pending.current.has(r.id)) return
    const focused = document.activeElement?.closest('[data-issue]')?.getAttribute('data-issue') === r.id
    const ok = await remove(r.projectId, 'issues', r.id, r.issueKey)
    if (!ok && focused) setRollbackFocus(r.id)
  }
  function patch(r: Row, changes: Patch) {
    // A queued write starting must not dismiss an earlier write's error.
    setError('')
    return data.enqueue(r.id, changes, () =>
      run(async () => {
        const saved = await write<Row>(
          client,
          path + '/issues/' + r.id,
          {
            ...changes,
            expected: { deviceId: catalog.deviceId }
          },
          'PATCH'
        )
        data.commit(r.id, saved)
        if (changes.archived !== undefined)
          notify(
            changes.archived ? '보관했어요.' : '복원했어요.',
            () => void patch(r, { archived: !changes.archived })
          )
      }, false).finally(reload)
    )
  }
  function copy(value: string) {
    void run(async () => {
      await navigator.clipboard.writeText(value)
      notify('클립보드에 복사했어요.')
    })
  }
  function link(r: Row) {
    return (
      location.origin +
      '/?workspace=' +
      encodeURIComponent(p.workspaceId) +
      '&issue=' +
      encodeURIComponent(r.id)
    )
  }
  return {
    p,
    path,
    client,
    scope,
    setScope: (next: string) => {
      if (scope !== next && selected) p.onFocusChange?.()
      setScope(next)
    },
    project,
    catalog,
    lib,
    library,
    storage,
    prefs,
    setPrefs,
    views,
    active,
    locked,
    enabled,
    configure,
    view,
    version,
    reload,
    refresh,
    editor,
    edit,
    transfers,
    setTransfer,
    manage,
    setManage,
    trashProject,
    setTrashProject,
    openTrash,
    restore,
    moving,
    remove,
    removeIssue,
    focusDetail,
    selected,
    row,
    open,
    close,
    full,
    mode,
    setMode,
    intake,
    setIntake,
    error,
    setError,
    success,
    notify,
    undo,
    created,
    toast,
    palette,
    setPalette,
    picker,
    pick,
    saveView,
    setSaveView,
    ...book,
    root,
    canWrite,
    admin,
    data,
    all,
    index,
    children,
    rows,
    opt,
    run,
    patch,
    copy,
    link,
    failure
  }
}
export type Ctx = ReturnType<typeof useController>
export const Plane = createContext<Ctx | null>(null)
export const usePlane = () => useContext(Plane)!
export function Alert() {
  const { error, setError } = usePlane()
  return error ? (
    <div role="alert" className="aw-alert">
      {error}
      <button type="button" onClick={() => setError('')}>
        닫기
      </button>
    </div>
  ) : null
}
export function Pop({
  label,
  trigger,
  children,
  className = ''
}: {
  label: string
  trigger: ReactNode
  children: (close: () => void) => ReactNode
  className?: string
}) {
  const popupId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null),
    box = useRef<HTMLDivElement>(null)
  const [shown, set] = useState(false)
  function close() {
    box.current?.hidePopover()
  }
  useLayoutEffect(() => {
    if (!shown) return
    const element = box.current!,
      button = triggerRef.current!
    const stage = button.closest('.plane')!
    const place = () => {
      const rect = button.getBoundingClientRect()
      const bounds = stage.getBoundingClientRect()
      // Keep the entire trigger outside the menu, especially destructive
      // entries. A second click in the same spot must only toggle the menu.
      const width = element.offsetWidth
      const above = rect.top - bounds.top - 10
      const below = bounds.bottom - rect.bottom - 10
      const height = Math.min(element.scrollHeight + 2, 510, innerHeight * 0.8)
      const left = rect.left - bounds.left - 10
      const right = bounds.right - rect.right - 10
      const toSide = Math.max(above, below) < height && Math.max(left, right) >= width
      element.style.setProperty(
        '--pl-available',
        Math.max(0, toSide ? bounds.height - 12 : Math.max(above, below)) + 'px'
      )
      const h = element.offsetHeight
      const x = toSide ? (left >= width ? rect.left - width - 4 : rect.right + 4) : rect.right - width
      const y = toSide ? rect.top : below >= h || below >= above ? rect.bottom + 4 : rect.top - h - 4
      element.style.left = Math.max(bounds.left + 6, Math.min(bounds.right - width - 6, x)) + 'px'
      element.style.top = Math.max(bounds.top + 6, Math.min(bounds.bottom - h - 6, y)) + 'px'
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(element)
    resize.observe(stage)
    window.addEventListener('resize', place)
    const hide = (e: Event) => {
      if (!element.contains(e.target as Node)) close()
    }
    document.addEventListener('scroll', hide, true)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', hide, true)
    }
  }, [shown])
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={label}
        title={label}
        ref={triggerRef}
        aria-expanded={shown}
        popoverTarget={popupId}
        onClick={(e) => e.stopPropagation()}
      >
        {trigger}
      </button>
      <div
        ref={box}
        id={popupId}
        className="pl-pop"
        popover="auto"
        onToggle={(e) => set(e.currentTarget.matches(':popover-open'))}
        onClick={(e) => e.stopPropagation()}
      >
        {shown && children(close)}
      </div>
    </>
  )
}
