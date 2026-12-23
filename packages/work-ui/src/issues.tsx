import { useCallback, useEffect, useState } from 'react'
import { tr } from '@aibo/words'
import { base, root, useData, type Props } from './shared.tsx'
import { Plane, Alert, useController } from './plane/context.tsx'
import { type Catalog } from './plane/model.ts'
import { Toolbar, SaveView } from './plane/toolbar.tsx'
import { ListBoard } from './plane/list.tsx'
import { Calendar, Gantt } from './plane/schedule.tsx'
import { Sheet } from './plane/sheet.tsx'
import { Trash } from './plane/trash.tsx'
import { Manage, Intake } from './plane/project.tsx'
import { Created, IssueForm, QuickAdd } from './plane/create.tsx'
import { Detail } from './plane/detail.tsx'
import { Commands, useShortcuts } from './plane/commands.tsx'
import './plane/style.css'

export function IssuesView(p: Props) {
  return <Workspace key={JSON.stringify([p.userId, p.workspaceId, p.projectId])} {...p} />
}
function Workspace(p: Props) {
  const [scope, setScope] = useState(p.projectId ?? '')
  const [initial, setInitial] = useState(p.focusId)
  useEffect(() => setInitial(p.focusId), [p.focusId])
  const focus = (id?: string) => {
    setInitial(undefined)
    p.onFocusChange?.(id)
  }
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion((v) => v + 1), [])
  const { data, error } = useData<Catalog>(
    p.client,
    base(p) + '/issue-catalog' + (scope ? '?projectId=' + scope : ''),
    version
  )
  useEffect(() => {
    const onFocus = () => refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refresh])
  if (!data || data.userId !== p.userId)
    return (
      <section className={root(p) + ' plane'} aria-label={tr('Issues')}>
        <div className="pl-empty">
          {error || data ? (
            <>
              <p role="alert">{tr("Can't load the projects. Check your access and the connection.")}</p>
              <button onClick={refresh}>{tr('Try again')}</button>
              {scope && <button onClick={() => setScope('')}>{tr('All projects')}</button>}
            </>
          ) : (
            tr('Loading…')
          )}
        </div>
      </section>
    )
  return (
    <Issues
      key={scope}
      args={[{ ...p, focusId: initial, onFocusChange: focus }, data, scope, setScope, refresh]}
    />
  )
}
function Issues({ args }: { args: Parameters<typeof useController> }) {
  const c = useController(...args)
  const feedback = c.manage !== 'catalog' && !c.trashProject && <Created />
  const detailId = c.selected && !c.moving.has(c.selected) ? c.selected : undefined
  const inDetail = detailId && c.created?.id === detailId && !c.undo
  const Layout = { list: ListBoard, kanban: ListBoard, sheet: Sheet, gantt: Gantt, calendar: Calendar }[
    c.view.layout
  ]
  return (
    <Plane.Provider value={c}>
      <section
        ref={c.root}
        className={root(c.p) + ' plane'}
        aria-label={tr('Issues')}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.defaultPrevented) return
          if (e.nativeEvent.isComposing || e.keyCode === 229) {
            e.stopPropagation()
            return
          }
          const el = e.target as HTMLElement
          if (
            el.matches(
              'input:is(:not([type]),[type=text],[type=search],[type=url]),textarea,[contenteditable=true]'
            )
          ) {
            e.stopPropagation()
            el.blur()
          }
        }}
      >
        <Keys />
        <div
          className="pl-stage"
          inert={!!detailId && (c.full || c.mode !== 'side-peek' || !!c.p.compact)}
        >
          <Toolbar />
          {c.intake && c.lib ? (
            <Intake />
          ) : c.data.error ? (
            <div className="pl-empty">
              <p role="alert">{tr("Couldn't load the issues.")}</p>
              <button onClick={c.reload}>{tr('Try again')}</button>
            </div>
          ) : !c.data.data ? (
            <div className="pl-empty">{tr('Loading issues…')}</div>
          ) : !c.project ? (
            <div className="pl-empty">{tr('No projects.')}</div>
          ) : !c.rows.length && c.view.layout !== 'kanban' && c.view.layout !== 'calendar' ? (
            <div className="pl-empty">
              {c.all.length ? tr('No issue matches.') : tr('Nothing to show.')}
              <QuickAdd />
            </div>
          ) : (
            <Layout />
          )}
        </div>
        {detailId && <Detail key={detailId} id={detailId} feedback={inDetail && feedback} />}
        <Alert />
        {!inDetail && feedback}
        {c.manage && c.canWrite && (c.lib || c.manage === 'newProject') && <Manage />}
        {c.saveView && <SaveView />}
        {c.editor && c.canWrite && c.library(c.editor.project) && <IssueForm initial={c.editor} />}
        {c.trashProject && c.canWrite && <Trash projectId={c.trashProject} />}
        {c.picker && !c.palette && <Commands key="picker" />}
        {c.palette && <Commands key="palette" />}
      </section>
    </Plane.Provider>
  )
}
function Keys() {
  useShortcuts()
  return null
}
