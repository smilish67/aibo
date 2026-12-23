import { createContext, Fragment, useContext, useEffect, useState } from 'react'
import { Folder, FolderOpen, GitBranch, Plus, PanelTop, FolderPlus } from 'lucide-react'
import { post, projectPath, type ShellProps } from '@aibo/client'
import type { FolderSelection, ProjectArea } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { Dialog, Entry, failure, localReview, useHost, useResource } from './shared'
import { FolderPicker, HostSelect, usePC } from './machine'
import { SessionList } from './sessions'

export const scopeKey = (project: string, area: string) =>
  area === 'main' ? project : project + '|' + area
const main: ProjectArea = {
  id: 'main',
  name: tr('Main'),
  host: 'local',
  kind: 'managed',
  folder: null,
  branch: null
}
export const scopePath = (path: string, id: string) =>
  id === 'main' ? path : path + '?area=' + encodeURIComponent(id)
export function useProjectAreas(props: ShellProps, speakingIn: string | null) {
  const { workspace, user, client, projectId: p } = props
  const key = 'aibo:areas:' + user.id + ':' + workspace.id + ':'
  const [groups, store] = useState<Record<string, ProjectArea[]>>({})
  const [errors, report] = useState<Record<string, string>>({})
  const [ids, set] = useState<Record<string, string>>({})
  const [visited, remember] = useState<{ p: string; area: string }[]>([])
  const [revision, refresh] = useState(0)
  const selected = (project: string) => {
    if (ids[project]) return ids[project]
    try {
      return localStorage.getItem(key + project) || 'main'
    } catch {
      return 'main'
    }
  }
  function choose(project: string, id: string) {
    set((list) => ({ ...list, [project]: id }))
    try {
      localStorage.setItem(key + project, id)
    } catch {
      /* persisted on Core, transient selection */
    }
  }
  function loadAreas(p: string | null) {
    if (!p) return
    let current = true
    client.request<ProjectArea[]>(projectPath(workspace.id, p) + '/areas').then(
      (rows) => {
        if (!current) return
        store((all) => ({ ...all, [p]: rows }))
        report((all) => ({ ...all, [p]: '' }))
        if (!rows.some((r) => r.id === selected(p))) choose(p, 'main')
      },
      (e) => {
        if (!current) return
        report((all) => ({ ...all, [p]: failure(e) }))
      }
    )
    return () => {
      current = false
    }
  }
  // Reading another project's areas must not mount its desktop or restore its tabs.
  const other = speakingIn === p ? null : speakingIn
  useEffect(() => loadAreas(p), [p, workspace.id, revision])
  useEffect(() => loadAreas(other), [other, workspace.id, revision])
  useEffect(
    () =>
      client.subscribe((e) => {
        if (
          e.type === 'ws:ready' ||
          (e.type === 'project:changed' && (e.projectId === p || e.projectId === other))
        )
          refresh((n) => n + 1)
      }),
    [client, p, other]
  )
  const area = p ? selected(p) : 'main'
  const ready = !p || !!groups[p] || area === 'main' || !!errors[p]
  useEffect(() => {
    if (!p || !ready) return
    remember((list) => (list.some((x) => x.p === p && x.area === area) ? list : [...list, { p, area }]))
  }, [p, area, ready])
  const list = (id: string) => groups[id] ?? [main]
  const current = p ? (list(p).find((g) => g.id === area) ?? main) : main
  return {
    groups,
    list,
    current,
    ready,
    errors,
    selected,
    visited,
    choose,
    reload: () => refresh((i) => i + 1),
    add: async (project: string, body: object) => {
      const next = await client.request<ProjectArea>(
        projectPath(workspace.id, project) + '/areas',
        post(body)
      )
      store((all) => ({
        ...all,
        [project]: [...(all[project] ?? [main]).filter((row) => row.id !== next.id), next]
      }))
      choose(project, next.id)
      return next
    }
  }
}
export const Areas = createContext<ReturnType<typeof useProjectAreas> | null>(null)
export const useAreas = () => useContext(Areas)!
export function Workspaces({
  project,
  mini,
  onSelect
}: {
  project: string
  mini: boolean
  onSelect: () => void
}) {
  const { writable, workspace, notify } = useHost()
  const { status } = usePC()
  const { current, list, choose, errors, reload } = useAreas()
  const [adding, show] = useState(false)
  // One folder is just the project. The list appears once there is a choice.
  const all = list(project)
  const rows = all.length > 1 ? all : []
  async function reveal(row: ProjectArea) {
    const ok = await window.aiboPC?.revealArea(workspace.id, project, row.id).catch(() => false)
    if (!ok) notify(tr("Can't open the working folder. Check where it is."))
  }
  return (
    <div
      className="pc-areas"
      role="group"
      aria-label={tr('Work areas of the project')}
      data-single={!rows.length}
    >
      {!mini && !rows.length && !errors[project] && (
        <div className="pc-tools">
          {all[0]?.folder && window.aiboPC && (
            <button
              title={tr('Open folder')}
              aria-label={tr('Open folder')}
              onClick={() => void reveal(all[0])}
            >
              <FolderOpen />
            </button>
          )}
          {writable && (
            <button
              title={tr('Add work area')}
              aria-label={tr('Add work area')}
              onClick={() => show(true)}
            >
              <Plus />
            </button>
          )}
        </div>
      )}
      {!mini && (rows.length > 0 || errors[project]) && (
        <div className="d-row">
          <small>{tr('Work area')}</small>
          {writable && (
            <button
              title={tr('Add work area')}
              aria-label={tr('Add work area')}
              className="d-end"
              onClick={() => show(true)}
            >
              <Plus />
            </button>
          )}
        </div>
      )}
      {rows.map((row) => {
        const Icon = row.kind === 'worktree' ? GitBranch : row.kind === 'folder' ? Folder : PanelTop
        const host = status?.machines.find((m) => m.id === row.host)?.name ?? ''
        return (
          <Fragment key={row.id}>
            <div className="pc-area">
              <button
                aria-label={tr('Work area {name}', { name: row.name })}
                title={[row.name, host, row.folder].filter(Boolean).join(' · ')}
                onClick={() => {
                  choose(project, row.id)
                  onSelect()
                }}
                aria-current={row.id === current.id}
              >
                <Icon />
                {!mini && (
                  <span className="d-truncate">
                    {row.name}
                    {row.branch && <small className="d-truncate">{row.branch}</small>}
                  </span>
                )}
              </button>
              {!mini && row.folder && window.aiboPC && (
                <button
                  title={tr('Open the folder of {name}', { name: row.name })}
                  onClick={() => void reveal(row)}
                >
                  <FolderOpen />
                </button>
              )}
            </div>
            <SessionList project={project} area={row.id} mini={mini} />
          </Fragment>
        )
      })}
      {!rows.length && <SessionList project={project} mini={mini} />}
      {mini && writable && rows.length > 0 && (
        <button title={tr('Add work area')} aria-label={tr('Add work area')} onClick={() => show(true)}>
          <FolderPlus />
        </button>
      )}
      {errors[project] && (
        <button title={errors[project]} onClick={reload}>
          {tr('Read again')}
        </button>
      )}
      {adding && (
        <AreaDialog
          project={project}
          done={() => {
            show(false)
            onSelect()
          }}
          close={() => show(false)}
        />
      )}
    </div>
  )
}
function AreaDialog({ project, done, close }: { project: string; done: () => void; close: () => void }) {
  const { workspace } = useHost()
  const { list, current, add } = useAreas()
  const { status } = usePC()
  const [host, setHost] = useState(status?.settings.preferredHost ?? current.host)
  const [picked, pick] = useState<FolderSelection>()
  const [kind, type] = useState('managed')
  const [from, source] = useState(current.id)
  const info = useResource<{ branch: string | null; present: boolean }>(
    localReview && status ? projectPath(workspace.id, project) + '/areas/' + from + '/info' : undefined
  )
  return (
    <Dialog title={tr('Add work area')} close={close}>
      <Entry
        label={tr('Add')}
        submit={async (data) => {
          await add(project, {
            name: String(data.get('name')).trim(),
            host: status && kind === 'managed' ? host : undefined,
            directory: kind === 'managed' ? picked : undefined,
            from: kind === 'git' ? from : undefined,
            branch: kind === 'git' ? String(data.get('branch') ?? '').trim() || undefined : undefined
          })
          done()
        }}
      >
        <label>
          {tr('Name of the work area')}
          <input name="name" required maxLength={200} autoFocus />
        </label>
        <small>
          {tr(
            'The project home and documents are shared. Files, tabs and sessions are kept separately here.'
          )}
        </small>
        {status && (
          <>
            <div className="pc-cats">
              <button type="button" aria-pressed={kind === 'managed'} onClick={() => type('managed')}>
                <Folder />
                {tr('Folder')}
              </button>
              <button type="button" aria-pressed={kind === 'git'} onClick={() => type('git')}>
                <GitBranch />
                {tr('Git worktree')}
              </button>
            </div>
            {kind === 'managed' ? (
              <>
                <FolderPicker value={picked} change={pick} />
                {!picked && <small>{tr('Leave it empty and Aibo makes a folder for it.')}</small>}
                {status.machines.length > 1 && <HostSelect value={host} change={setHost} />}
              </>
            ) : (
              <>
                <label>
                  {tr('Based on')}
                  <select value={from} onChange={(e) => source(e.target.value)}>
                    {list(project)
                      .filter((r) => r.folder)
                      .map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                        </option>
                      ))}
                  </select>
                </label>
                <small>
                  {info.data?.branch
                    ? tr('Current branch · {branch}', { branch: info.data.branch })
                    : info.data
                      ? tr('The folder it is based on has to be a Git repository with a commit.')
                      : tr('Checking the repository…')}
                </small>
                <label>
                  {tr('New branch name (optional)')}
                  <input name="branch" maxLength={120} placeholder={tr('Created for you')} />
                </label>
              </>
            )}
          </>
        )}
      </Entry>
    </Dialog>
  )
}
