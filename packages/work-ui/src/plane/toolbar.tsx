/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Korean menus, scoped personal and Core project views with owner locks.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/layout-selection.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/display-filters/order-by.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/display-filters/group-by.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/display-filters/sub-group-by.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/filters/header/display-filters/display-properties.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/views/form.tsx
 */
import { useState } from 'react'
import {
  CalendarDays,
  ChartGantt,
  ChevronDown,
  ChevronRight,
  Columns3,
  Filter,
  Folder,
  Inbox,
  List,
  Lock,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Table2,
  Trash2,
  X,
  Bookmark,
  RefreshCw
} from 'lucide-react'
import { tr } from '@aibo/words'
import { Overlay, write } from '../shared.tsx'
import { Alert, Pop, usePlane } from './context.tsx'
import {
  keys,
  groupNames,
  orderNames,
  propNames,
  filterNames,
  layouts,
  defaults,
  toggle,
  type Group,
  type Config,
  type View
} from './model.ts'
const icons = { list: List, kanban: Columns3, calendar: CalendarDays, sheet: Table2, gantt: ChartGantt }
function LayoutSelection() {
  const {
    view: { layout: selectedLayout },
    configure,
    alone
  } = usePlane()
  const offered = keys(layouts).filter(
    (key) => !alone || key === 'list' || key === 'kanban' || key === selectedLayout
  )
  const handleOnChange = (layoutKey: keyof typeof layouts) => {
    if (keys(layouts).includes(layoutKey) && selectedLayout !== layoutKey)
      configure({ layout: layoutKey })
  }
  return (
    <div className="pl-layouts" role="group" aria-label={tr('Layout')}>
      {offered.map((key) => {
        const Icon = icons[key],
          label = tr('{layouts}', { layouts: layouts[key] })
        return (
          <button
            key={key}
            title={label}
            aria-label={label}
            aria-pressed={selectedLayout === key}
            onClick={() => handleOnChange(key)}
          >
            <Icon />
          </button>
        )
      })}
    </div>
  )
}
function Display() {
  const { view, configure, enabled } = usePlane()
  const isManual = view.order === 'sortOrder',
    board = view.layout === 'kanban'
  const options = keys(groupNames).filter(enabled)
  const handleFieldChange = (order: Config['order']) => {
    if (order === 'sortOrder' || isManual)
      configure({ order, desc: ['createdAt', 'updatedAt', 'sequenceId'].includes(order) })
    else configure({ order })
  }
  const filteredDisplayProperties = keys(propNames).filter(enabled)
  return (
    <>
      {(board || view.layout === 'list') && (
        <label>
          {tr('Group by')}
          <select
            aria-label={tr('Group by')}
            value={view.group}
            onChange={(e) =>
              configure({
                group: e.target.value as Group,
                subGroup: view.subGroup === e.target.value ? '' : view.subGroup
              })
            }
          >
            {!board && <option value="">{tr('No groups')}</option>}
            {options
              .filter((key) => !board || key !== view.subGroup)
              .map((k) => (
                <option key={k} value={k}>
                  {groupNames[k]}
                </option>
              ))}
          </select>
        </label>
      )}
      {board && (
        <label>
          {tr('Then by')}
          <select
            aria-label={tr('Then by')}
            value={view.subGroup}
            onChange={(e) => configure({ subGroup: e.target.value as Group })}
          >
            <option value="">{tr('No groups')}</option>
            {options
              .filter((key) => key !== view.group)
              .map((k) => (
                <option key={k} value={k}>
                  {groupNames[k]}
                </option>
              ))}
          </select>
        </label>
      )}
      <label>
        {tr('Sort by')}
        <select
          aria-label={tr('Sort by')}
          value={view.order}
          onChange={(e) => handleFieldChange(e.target.value as Config['order'])}
        >
          {keys(orderNames).map((k) => (
            <option key={k} value={k}>
              {orderNames[k]}
            </option>
          ))}
        </select>
      </label>
      {!isManual && (
        <label>
          {tr('Direction')}
          <select
            aria-label={tr('Direction')}
            value={view.desc ? 'desc' : 'asc'}
            onChange={(e) => configure({ desc: e.target.value === 'desc' })}
          >
            <option value="asc">{tr('Ascending')}</option>
            <option value="desc">{tr('Descending')}</option>
          </select>
        </label>
      )}
      {(board || view.layout === 'list') && view.group && (
        <button
          role="switch"
          aria-checked={view.empty}
          onClick={() => configure({ empty: !view.empty })}
        >
          {tr('Show empty groups')} <span className="pl-switch" />
        </button>
      )}
      {['list', 'sheet', 'kanban'].includes(view.layout) && (
        <>
          <hr />
          <small>{tr('Properties shown')}</small>
          <div className="pl-wrap">
            {filteredDisplayProperties.map((property) => {
              const isSelected = view.properties.includes(property)
              return (
                <button
                  key={property}
                  aria-pressed={isSelected}
                  onClick={() => configure({ properties: toggle(view.properties, property) })}
                >
                  {propNames[property]}
                </button>
              )
            })}
          </div>
        </>
      )}
    </>
  )
}
function Filters() {
  const {
    view: { filters },
    opt,
    configure,
    enabled
  } = usePlane()
  const [folded, fold] = useState(false)
  const active = keys(filters).filter((k) => filters[k])
  function change(key: keyof typeof filters, value: string) {
    const next = { ...filters }
    if (value) next[key] = value
    else delete next[key]
    configure({ filters: next })
  }
  function selector(key: keyof typeof filters) {
    return (
      <select
        key={key}
        aria-label={tr('Filter {filterNames}', { filterNames: filterNames[key] })}
        value={filters[key] ?? ''}
        onChange={(e) => change(key, e.target.value)}
      >
        <option value="">{tr('{filterNames}: all', { filterNames: filterNames[key] })}</option>
        {opt.values[key].map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
    )
  }
  return (
    <div className="pl-filter">
      <Pop
        label={tr('Filter')}
        trigger={
          <>
            <Filter />
            {tr('Filter{note}', { note: active.length ? ' ' + active.length : '' })}
          </>
        }
      >
        {() => (
          <>
            <input
              type="search"
              aria-label={tr('Search issues')}
              value={filters.q ?? ''}
              onChange={(e) => change('q', e.target.value)}
              maxLength={255}
              placeholder={tr('Search number, title, text')}
            />
            {keys(filterNames)
              .filter((k) => k !== 'q' && k !== 'state' && enabled(k))
              .map((k) => (
                <label key={k}>
                  {filterNames[k]}
                  {selector(k)}
                </label>
              ))}
          </>
        )}
      </Pop>
      {selector('state')}
      {!!active.length && (
        <>
          <button
            aria-label={folded ? tr('Show filters') : tr('Hide filters')}
            onClick={() => fold(!folded)}
          >
            {folded ? <ChevronRight /> : <ChevronDown />}
          </button>
          {!folded &&
            active.map((k) => (
              <button
                className="pl-chip"
                key={k}
                aria-label={tr('Remove filter {filterNames}', { filterNames: filterNames[k] })}
                onClick={() => change(k, '')}
              >
                {filterNames[k]} · {opt.values[k].find((v) => v.id === filters[k])?.name ?? filters[k]}{' '}
                <X />
              </button>
            ))}
          <button onClick={() => configure({ filters: {} })}>{tr('Reset')}</button>
        </>
      )}
    </div>
  )
}
export function SaveView() {
  const {
    scope,
    prefs,
    setPrefs,
    setSaveView,
    setError,
    saveView,
    view,
    active,
    client,
    path,
    refresh,
    run,
    p,
    lib
  } = usePlane()
  const update = saveView === 'update' ? active : undefined
  const isShared = !!scope && !!lib.settings.views
  const [shared, setShared] = useState(
    isShared && (!update || !prefs.privateViews.some((v) => v.id === update.id))
  )
  const [locked, lock] = useState(false)
  const [busy, set] = useState(false)
  return (
    <Overlay title={update ? tr('Edit view') : tr('New view')} close={() => setSaveView(undefined)}>
      <Alert />
      <form
        className="aw-pad"
        onSubmit={(e) => {
          e.preventDefault()
          const name = String(new FormData(e.currentTarget).get('name')).trim()
          if (!name || busy) return
          set(true)
          void run(async () => {
            const data = { name, config: view, locked: shared && locked }
            const { id } = shared
              ? await write<{ id: string }>(
                  client,
                  path + '/projects/' + scope + '/issue-views' + (update ? '/' + update.id : ''),
                  data,
                  update ? 'PATCH' : 'POST'
                )
              : { id: update?.id ?? crypto.randomUUID() }
            const value = { ...data, id, ownerId: p.userId }
            const stored = setPrefs(
              {
                config: view,
                selected: id,
                privateViews: shared
                  ? prefs.privateViews
                  : [...prefs.privateViews.filter((v) => v.id !== id), value]
              },
              !shared
            )
            if (!shared && !stored) {
              setError(tr("Can't save a personal view. Check the browser's storage."))
              return
            }
            setSaveView(undefined)
            refresh()
          }).finally(() => set(false))
        }}
      >
        <label>
          {tr('View name')}
          <input
            name="name"
            required
            pattern=".*\S.*"
            maxLength={200}
            data-autofocus
            defaultValue={update?.name}
          />
        </label>
        <p>
          {tr('{layouts} · by {orderNames} · {count} {count/filter/filters}', {
            layouts: layouts[view.layout],
            orderNames: orderNames[view.order],
            count: keys(view.filters).length
          })}
        </p>
        <small>{view.properties.map((k) => propNames[k]).join(' · ')}</small>
        {isShared && !update && (
          <label>
            <input type="checkbox" checked={shared} onChange={() => setShared(!shared)} />{' '}
            {tr('Share with the project')}
          </label>
        )}
        {shared ? (
          <label>
            <input type="checkbox" checked={locked} onChange={() => lock(!locked)} /> {tr('Lock view')}
          </label>
        ) : (
          <small>{tr('Saved to my account on this device.')}</small>
        )}
        <button className="aw-primary" disabled={busy}>
          {tr('Save view')}
        </button>
      </form>
    </Overlay>
  )
}
export function Toolbar() {
  const c = usePlane()
  const {
    catalog,
    p,
    project,
    scope,
    setScope,
    rows,
    canWrite,
    admin,
    setManage,
    edit,
    setPalette,
    intake,
    setIntake,
    active,
    prefs,
    setPrefs,
    locked,
    views,
    setSaveView,
    drafts
  } = c
  const current = p.currentProjectId ?? p.projectId
  const choose = (v?: View) =>
    setPrefs({
      ...prefs,
      selected: v?.id,
      modified: false,
      config: v?.config ?? (p.compact ? { ...defaults, empty: false } : defaults)
    })
  return (
    <>
      <header className="pl-top">
        <strong>{tr('Issues')}</strong>
        <span className="pl-count">{rows.length}</span>
        {current && (
          <button
            className="pl-scope"
            aria-pressed={scope === current}
            onClick={() => setScope(scope ? '' : current)}
            title={scope ? tr('See all projects') : tr('See only this project')}
          >
            <Folder />
            {scope === current ? tr('This project') : scope ? tr('All projects') : tr('All projects')}
          </button>
        )}
        <Pop
          className="pl-project"
          label={tr('Choose a project')}
          trigger={
            <>
              {scope ? catalog.projects.find((x) => x.id === scope)?.name : tr('Project')}
              <ChevronDown />
            </>
          }
        >
          {(close) => (
            <>
              <button
                onClick={() => {
                  close()
                  setScope('')
                }}
                aria-pressed={!scope}
              >
                {tr('All projects')}
              </button>
              {catalog.projects.map((x) => (
                <button
                  key={x.id}
                  aria-pressed={scope === x.id}
                  onClick={() => {
                    close()
                    setScope(x.id)
                  }}
                >
                  {x.keyPrefix} · {x.name}
                </button>
              ))}
              {canWrite && (
                <button
                  onClick={() => {
                    close()
                    setManage('newProject')
                  }}
                >
                  <Plus />
                  {tr('Create project')}
                </button>
              )}
            </>
          )}
        </Pop>
        <div className="pl-spacer" />
        {project && !c.alone && (
          <button
            className="pl-intake"
            title={tr('Project requests')}
            aria-label={tr('Project requests')}
            aria-pressed={intake}
            onClick={() => setIntake(!intake)}
          >
            <Inbox />
            <span>{tr('Requests')}</span>
          </button>
        )}
        <button
          aria-label={tr('Search commands')}
          title={tr('Search commands (Ctrl / ⌘ K)')}
          onClick={() => setPalette(true)}
        >
          <Search />
        </button>
        {project && canWrite && (
          <button title={tr('Trash')} aria-label={tr('Trash')} onClick={c.openTrash}>
            <Trash2 />
          </button>
        )}
        {project && canWrite && (
          <Pop label={tr('Project settings')} trigger={<Settings2 />}>
            {(close) => (
              <>
                <small>{catalog.projects.find((x) => x.id === project)?.name}</small>
                <button
                  onClick={() => {
                    close()
                    setManage('catalog')
                  }}
                >
                  {c.used('cycle') || c.used('module')
                    ? tr('Manage cycles, modules and labels')
                    : tr('Manage labels')}
                </button>
                {admin && (
                  <>
                    {!c.alone && (
                      <button
                        onClick={() => {
                          close()
                          setManage('settings')
                        }}
                      >
                        {tr('Features')}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        close()
                        setManage('project')
                      }}
                    >
                      {tr('General')}
                    </button>
                  </>
                )}
                <button
                  onClick={() => {
                    close()
                    c.refresh()
                    c.reload()
                  }}
                >
                  <RefreshCw />
                  {tr('Refresh§issues')}
                </button>
              </>
            )}
          </Pop>
        )}
        {canWrite && drafts.length > 0 && (
          <Pop label={tr('Open drafts')} trigger={tr('Drafts {count}', { count: drafts.length })}>
            {(close) => (
              <>
                {drafts.map((d) => (
                  <div key={d.draftId} className="pl-line pl-draft">
                    <button
                      onClick={() => {
                        close()
                        edit(d)
                      }}
                    >
                      {d.seed?.title?.trim() || tr('Untitled')}
                      {d.editId ? ' ' + tr('· edit') : d.accept ? ' ' + tr('· accept request') : ''}
                    </button>
                    <button
                      aria-label={tr('Delete draft {note}', {
                        note: d.seed?.title?.trim() || tr('Untitled')
                      })}
                      onClick={() => {
                        close()
                        c.discard(d)
                      }}
                    >
                      <X />
                    </button>
                  </div>
                ))}
              </>
            )}
          </Pop>
        )}
        {canWrite && (
          <button
            className="aw-primary"
            aria-label={project ? tr('New issue') : tr('New project')}
            title={project ? tr('New issue (C)') : tr('New project')}
            onClick={() => (project ? edit({ project }) : setManage('newProject'))}
          >
            <Plus />
            {project ? tr('New issue') : tr('New project')}
          </button>
        )}
      </header>
      {!intake && (
        <div className="pl-toolbar">
          <Pop
            label={tr('Saved views')}
            trigger={
              <>
                {locked ? <Lock /> : <Bookmark />}
                {active?.name ?? tr('All issues')}
                {active && !locked && prefs.modified && <span title={tr('Changes not saved')}>·</span>}
                <ChevronDown />
              </>
            }
          >
            {(close) => (
              <>
                <button
                  onClick={() => {
                    close()
                    choose()
                  }}
                >
                  {tr('All issues · as at first')}
                </button>
                {views.map((v) => (
                  <button
                    key={v.id}
                    aria-pressed={active?.id === v.id}
                    onClick={() => {
                      close()
                      choose(v)
                    }}
                  >
                    {v.locked && <Lock />}
                    {v.name}
                    <small>{prefs.privateViews.includes(v) ? tr('Personal') : tr('Shared')}</small>
                  </button>
                ))}
                {canWrite && (
                  <>
                    {active?.ownerId === p.userId &&
                      (locked ? (
                        <button
                          onClick={() =>
                            void c.run(async () => {
                              await write(
                                c.client,
                                c.path + '/projects/' + scope + '/issue-views/' + active.id + '/unlock',
                                {},
                                'PATCH'
                              )
                              c.refresh()
                              close()
                            })
                          }
                        >
                          {tr('Unlock')}
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            close()
                            setSaveView('update')
                          }}
                        >
                          {tr('Edit this view')}
                        </button>
                      ))}
                    <button
                      onClick={() => {
                        close()
                        setSaveView('create')
                      }}
                    >
                      <Plus />
                      {tr('Save as a new view')}
                    </button>
                  </>
                )}
              </>
            )}
          </Pop>
          {!locked && (
            <>
              <LayoutSelection />
              <div className="pl-spacer" />
              <Filters />
              <Pop
                label={tr('Display settings')}
                trigger={
                  <>
                    <SlidersHorizontal />
                    {tr('Display')}
                  </>
                }
              >
                {() => <Display />}
              </Pop>
            </>
          )}
        </div>
      )}
    </>
  )
}
