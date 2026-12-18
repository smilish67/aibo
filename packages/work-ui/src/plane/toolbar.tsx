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
    configure
  } = usePlane()
  const handleOnChange = (layoutKey: keyof typeof layouts) => {
    if (keys(layouts).includes(layoutKey) && selectedLayout !== layoutKey)
      configure({ layout: layoutKey })
  }
  return (
    <div className="pl-layouts" role="group" aria-label="표시 방식">
      {keys(layouts).map((key) => {
        const Icon = icons[key],
          label = layouts[key] + ' 보기'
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
          그룹 기준
          <select
            aria-label="그룹 기준"
            value={view.group}
            onChange={(e) =>
              configure({
                group: e.target.value as Group,
                subGroup: view.subGroup === e.target.value ? '' : view.subGroup
              })
            }
          >
            {!board && <option value="">그룹 해제</option>}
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
          보조 그룹
          <select
            aria-label="보조 그룹"
            value={view.subGroup}
            onChange={(e) => configure({ subGroup: e.target.value as Group })}
          >
            <option value="">그룹 해제</option>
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
        정렬 기준
        <select
          aria-label="정렬 기준"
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
          정렬 방향
          <select
            aria-label="정렬 방향"
            value={view.desc ? 'desc' : 'asc'}
            onChange={(e) => configure({ desc: e.target.value === 'desc' })}
          >
            <option value="asc">오름차순</option>
            <option value="desc">내림차순</option>
          </select>
        </label>
      )}
      {(board || view.layout === 'list') && view.group && (
        <button
          role="switch"
          aria-checked={view.empty}
          onClick={() => configure({ empty: !view.empty })}
        >
          빈 그룹 표시 <span className="pl-switch" />
        </button>
      )}
      {['list', 'sheet', 'kanban'].includes(view.layout) && (
        <>
          <hr />
          <small>표시 속성</small>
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
        aria-label={filterNames[key] + ' 필터'}
        value={filters[key] ?? ''}
        onChange={(e) => change(key, e.target.value)}
      >
        <option value="">{filterNames[key]} 전체</option>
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
        label="필터"
        trigger={
          <>
            <Filter />
            필터{active.length ? ' ' + active.length : ''}
          </>
        }
      >
        {() => (
          <>
            <input
              type="search"
              aria-label="이슈 찾기"
              value={filters.q ?? ''}
              onChange={(e) => change('q', e.target.value)}
              maxLength={255}
              placeholder="번호, 제목, 본문 검색"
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
          <button aria-label={folded ? '조건 펼치기' : '조건 접기'} onClick={() => fold(!folded)}>
            {folded ? <ChevronRight /> : <ChevronDown />}
          </button>
          {!folded &&
            active.map((k) => (
              <button
                className="pl-chip"
                key={k}
                aria-label={filterNames[k] + ' 조건 삭제'}
                onClick={() => change(k, '')}
              >
                {filterNames[k]} · {opt.values[k].find((v) => v.id === filters[k])?.name ?? filters[k]}{' '}
                <X />
              </button>
            ))}
          <button onClick={() => configure({ filters: {} })}>초기화</button>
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
    <Overlay title={update ? '보기 수정' : '새 보기'} close={() => setSaveView(undefined)}>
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
              setError('개인 보기를 저장할 수 없습니다. 브라우저 저장 공간을 확인하세요.')
              return
            }
            setSaveView(undefined)
            refresh()
          }).finally(() => set(false))
        }}
      >
        <label>
          보기 이름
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
          {layouts[view.layout]} · {orderNames[view.order]}순 · 조건 {keys(view.filters).length}개
        </p>
        <small>{view.properties.map((k) => propNames[k]).join(' · ')}</small>
        {isShared && !update && (
          <label>
            <input type="checkbox" checked={shared} onChange={() => setShared(!shared)} /> 프로젝트
            구성원과 공유
          </label>
        )}
        {shared ? (
          <label>
            <input type="checkbox" checked={locked} onChange={() => lock(!locked)} /> 보기 잠금
          </label>
        ) : (
          <small>이 기기의 내 계정에 저장됩니다.</small>
        )}
        <button className="aw-primary" disabled={busy}>
          보기 저장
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
        <strong>이슈</strong>
        <span className="pl-count">{rows.length}</span>
        {current && (
          <button
            className="pl-scope"
            aria-pressed={scope === current}
            onClick={() => setScope(scope ? '' : current)}
            title={scope ? '전체 워크스페이스로 전환' : '현재 프로젝트만 보기'}
          >
            <Folder />
            {scope === current ? '현재 프로젝트' : scope ? '전체로 전환' : '전체 워크스페이스'}
          </button>
        )}
        <Pop
          label="프로젝트 선택"
          trigger={
            <>
              {scope ? catalog.projects.find((x) => x.id === scope)?.name : '프로젝트'}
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
                전체 워크스페이스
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
                  프로젝트 만들기
                </button>
              )}
            </>
          )}
        </Pop>
        <div className="pl-spacer" />
        {project && (
          <button
            className="pl-intake"
            title="프로젝트 접수"
            aria-label="프로젝트 접수"
            aria-pressed={intake}
            onClick={() => setIntake(!intake)}
          >
            <Inbox />
            <span>접수</span>
          </button>
        )}
        <button aria-label="명령 검색" title="명령 검색 (Ctrl / ⌘ K)" onClick={() => setPalette(true)}>
          <Search />
        </button>
        {project && canWrite && (
          <button title="휴지통" aria-label="휴지통" onClick={c.openTrash}>
            <Trash2 />
          </button>
        )}
        {project && canWrite && (
          <Pop label="프로젝트 설정" trigger={<Settings2 />}>
            {(close) => (
              <>
                <small>{catalog.projects.find((x) => x.id === project)?.name}</small>
                <button
                  onClick={() => {
                    close()
                    setManage('catalog')
                  }}
                >
                  사이클, 모듈, 라벨 관리
                </button>
                {admin && (
                  <>
                    <button
                      onClick={() => {
                        close()
                        setManage('settings')
                      }}
                    >
                      기능 설정
                    </button>
                    <button
                      onClick={() => {
                        close()
                        setManage('project')
                      }}
                    >
                      일반 설정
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
                  새로 고침
                </button>
              </>
            )}
          </Pop>
        )}
        {canWrite && drafts.length > 0 && (
          <Pop label="초안 열기" trigger={'초안 ' + drafts.length}>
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
                      {d.seed?.title?.trim() || '제목 없음'}
                      {d.editId ? ' · 수정' : d.accept ? ' · 접수 수락' : ''}
                    </button>
                    <button
                      aria-label={(d.seed?.title?.trim() || '제목 없음') + ' 초안 삭제'}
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
            aria-label={project ? '새 이슈' : '새 프로젝트'}
            title={project ? '새 이슈 (C)' : '새 프로젝트'}
            onClick={() => (project ? edit({ project }) : setManage('newProject'))}
          >
            <Plus />
            {project ? '새 이슈' : '새 프로젝트'}
          </button>
        )}
      </header>
      {!intake && (
        <div className="pl-toolbar">
          <Pop
            label="저장된 보기"
            trigger={
              <>
                {locked ? <Lock /> : <Bookmark />}
                {active?.name ?? '모든 이슈'}
                {active && !locked && prefs.modified && <span title="저장하지 않은 변경">·</span>}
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
                  모든 이슈 · 기본 설정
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
                    <small>{prefs.privateViews.includes(v) ? '개인' : '공유'}</small>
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
                          잠금 해제
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            close()
                            setSaveView('update')
                          }}
                        >
                          현재 보기 수정
                        </button>
                      ))}
                    <button
                      onClick={() => {
                        close()
                        setSaveView('create')
                      }}
                    >
                      <Plus />새 보기로 저장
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
                label="표시 설정"
                trigger={
                  <>
                    <SlidersHorizontal />
                    표시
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
