import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { SETUP_ENTITY } from '../../../../shared/aibo/setup'
import { captureSessions } from './session-archive/model'
import { SessionArchive } from './session-archive'
import { hasOsFileDragTypes } from '@/lib/files/drop/os-file-drop-cancellation-guard'
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { PanelRightOpen, Upload } from 'lucide-react'
import { AreaToolbar } from './AreaToolbar'
import { toast } from 'sonner'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { Button } from '@/components/ui/button'
import { useCatalog } from './area-catalog'
import { useAreas, matchesArea, updateArea, saveChannels, type Area } from './area-store'
import {
  useNavigation,
  setAreaDialog,
  openArea,
  areaRoute,
  handoff,
  type Destination
} from './area-navigation'
import { AreaHome } from './home/AreaHome'
import { setHomeApp, type BlockKind } from './home/home-layout'
import { AreaFiles, addAreaFiles } from './files'
import { RecordsView, recordContext } from './records'
import { AreaSessions, useAreaSessions, openAreaSession } from './sessions'
import { ArtifactStudio, ArtifactView, artifactPrompt, type ArtifactContext } from './studio'
import { SourceAssignments } from './sessions/SourceAssignments'
import type { RequestOrigin } from './sessions/delegation'
import { useTranslate } from '@/i18n/use-translate'

const SetupPage = lazy(() => import('./setup/SetupPage'))
const CharacterStudio = lazy(() => import('./characters/CharacterStudio'))

type PaneProps = { entityId: string; worktreeId: string }
type Route = NonNullable<ReturnType<typeof areaRoute>>
function AreaContent({
  area,
  route,
  entityId,
  worktreeId,
  focusId
}: PaneProps & { area: Area; route: Route; focusId?: string }): React.JSX.Element {
  const t = useTranslate()
  const [dropping, setDropping] = useState(false)
  const { id, title, files, apps, records, linkedIds } = area
  const areas = useAreas((s) => s.areas)
  const channels = useAreas((s) => s.channels)
  const { draft, generated } = area
  const profileId = useAreas((s) => s.profileId)
  const appScope = JSON.stringify([profileId, id])
  const sessions = useAreaSessions(worktreeId, linkedIds)
  useEffect(() => {
    if (!linkedIds.length || (route.kind !== 'sessions' && route.kind !== 'home')) {
      return
    }
    const history = captureSessions(worktreeId, linkedIds, area.history)
    if (history !== area.history) {
      updateArea(id, { history })
    }
  }, [worktreeId, id, linkedIds, area.history, route.kind, sessions])
  const context: ArtifactContext = {
    ...recordContext(records),
    sessions,
    files: files.map((file) => ({ id: file.id, title: file.title }))
  }
  const open = (kind: Destination, item?: string): void => openArea(id, kind, item)
  const assign = (appId: string): void => {
    updateArea(id, (current) => ({ layout: setHomeApp(current.layout, appId) }))
    open('home')
  }
  const request = (prompt: string, origin?: RequestOrigin): void => {
    handoff(id, 'drafts', prompt, origin)
    open('sessions')
  }
  const createApp = (prompt: string): void => request(artifactPrompt(prompt))
  const navigate = (kind: keyof ArtifactContext, item: string): void => {
    if (!context[kind].some((entry) => entry.id === item)) {
      toast.error(
        t('aibo.this_item_is_unavailable_in_d3c5f4', 'This item is unavailable in this area.')
      )
      return
    }
    if (kind === 'sessions') {
      openAreaSession(worktreeId, item)
    } else {
      open(kind, item)
    }
  }
  const renderTool = (kind: BlockKind, compact: boolean, appId?: string): ReactNode => {
    switch (kind) {
      case 'app': {
        const app = apps.find((item) => item.id === appId)
        if (!app) {
          return (
            <Button variant="outline" size="sm" onClick={() => open('studio')}>
              {t('aibo.choose_an_app_in_studio_57130e', 'Choose an app in App Studio')}
            </Button>
          )
        }
        return (
          <RecoverableRenderErrorBoundary
            boundaryId="aibo.artifact"
            reportAsCrash={false}
            surface="page"
            resetKey={app.versions[0].id}
            title={t('aibo.couldnt_display_this_app_25b7ba', 'Couldn’t display this app.')}
            description={t(
              'aibo.select_an_older_version_in_6f82eb',
              'Select an older version in App Studio or try again.'
            )}
          >
            <ArtifactView
              key={app.id}
              app={app}
              areaId={appScope}
              context={context}
              onNavigate={navigate}
            />
          </RecoverableRenderErrorBoundary>
        )
      }
      case 'files':
        return (
          <AreaFiles
            area={area}
            worktreeId={worktreeId}
            compact={compact}
            focusId={compact ? undefined : focusId}
            onRequest={request}
          />
        )
      case 'sessions':
        return (
          <AreaSessions
            area={area}
            worktreeId={worktreeId}
            compact={compact}
            linkedIds={linkedIds}
            onLink={(ids) =>
              updateArea(id, (current) => {
                const kept = current.history.filter(
                  (item) =>
                    item.worktreeId !== worktreeId ||
                    item.instance !== area.instance ||
                    !current.linkedIds.includes(item.id) ||
                    ids.includes(item.id)
                )
                return {
                  linkedIds: ids,
                  dispatches: current.dispatches.filter((row) => ids.includes(row.tabId)),
                  history: captureSessions(worktreeId, ids, kept)
                }
              })
            }
            draft={compact ? undefined : draft}
            onClearDraft={() => handoff(id, 'drafts')}
            onGenerated={(html) => {
              handoff(id, 'generated', html)
              open('studio')
            }}
          />
        )
      case 'arcadia':
      case 'automation':
      case 'calendar':
      case 'channels':
      case 'tickets':
        return (
          <RecordsView
            profileId={profileId}
            areaId={id}
            title={title}
            kind={kind}
            compact={compact}
            files={files}
            onFile={(item) => open('files', item)}
            assignment={{ area, worktreeId }}
            renderDispatch={(kind, item) => (
              <SourceAssignments area={area} kind={kind} item={item} />
            )}
            onAreaFile={(target, item) => openArea(target, 'files', item)}
            areas={areas
              .filter((a) => !a.archived)
              .map((a) => ({
                areaId: a.id,
                title: a.project === a.title ? a.title : `${a.project} / ${a.title}`,
                records: a.records,
                files: a.files
              }))}
            onAreaOpen={openArea}
            records={records}
            channels={channels}
            onChannels={saveChannels}
            onChange={(next) => updateArea(id, { records: next })}
            focusId={compact ? undefined : focusId}
            onRequest={request}
            onOpen={open}
          />
        )
    }
  }
  const renderPage = (): ReactNode => {
    if (route.kind === 'home') {
      return (
        <AreaHome
          key={id}
          title={title}
          project={area.project}
          apps={apps}
          layout={area.layout}
          onChange={(layout) => updateArea(id, { layout })}
          onRename={() => setAreaDialog({ kind: 'edit', id })}
          onStudio={() => open('studio')}
          onOpenApp={(item) => open('app', item)}
          onRequest={createApp}
          renderBlock={(kind, item) => renderTool(kind, true, item)}
        />
      )
    }
    if (route.kind === 'characters') {
      return (
        <Suspense fallback={null}>
          <CharacterStudio key={appScope} area={area} worktreeId={worktreeId} focusId={focusId} />
        </Suspense>
      )
    }
    if (route.kind === 'studio') {
      return (
        <ArtifactStudio
          apps={apps}
          areaId={appScope}
          context={context}
          onNavigate={navigate}
          onRequest={createApp}
          initialHTML={generated}
          onChange={(next) => {
            updateArea(id, { apps: next })
            handoff(id, 'generated')
          }}
          onHome={assign}
          onOpen={(item) => open('app', item)}
        />
      )
    }
    return renderTool(route.kind, false, route.appId)
  }
  const addFiles = async (dropped: File[]): Promise<void> => {
    try {
      const imported = await addAreaFiles(area, dropped, () => {
        toast.error(t('aibo.file_cleanup_failed', 'Could not remove an unused file copy.'))
      })
      if (!imported.length) {
        toast.error(
          t('aibo.file_add_changed', 'The area changed. Check your files before trying again.')
        )
        return
      }
      toast.success(
        t('aibo.added_files_to_be9f07', 'Added files to {{value0}} ({{value1}}).', {
          value0: title,
          value1: imported.length
        }),
        {
          action: {
            label: t('aibo.open_e56371', 'Open'),
            onClick: () => open('files', imported[0].id)
          }
        }
      )
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('aibo.couldnt_copy_the_files_44561c', 'Couldn’t copy the files.')
      )
    }
  }
  const root = useRef<HTMLDivElement>(null)
  const drop = useOsFileDropOwner(root, {
    kind: 'files',
    onFiles: (items) => {
      setDropping(false)
      void addFiles(items)
    }
  })
  return (
    <div
      ref={drop}
      data-aibo-area={id}
      data-aibo-page={route.kind}
      className="flex flex-col relative min-h-0 h-full w-full min-w-0 bg-background text-foreground"
      onDragEnter={(event) => {
        if (hasOsFileDragTypes(event.dataTransfer.types)) {
          const nearest =
            event.target instanceof Element && event.target.closest('[data-os-file-drop-owner]')
          setDropping(nearest === event.currentTarget)
        }
      }}
      onDragLeave={(event) => {
        if (
          !(
            event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
          )
        ) {
          setDropping(false)
        }
      }}
    >
      <AreaToolbar area={area} route={route} entityId={entityId} worktreeId={worktreeId} />
      {route.kind === 'sessions' && (
        <SessionArchive
          items={area.history}
          worktreeId={worktreeId}
          liveIds={sessions.map((session) => session.id)}
          onRemove={(item) =>
            updateArea(id, (current) => ({
              history: current.history.filter((entry) => entry !== item)
            }))
          }
        />
      )}
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden">{renderPage()}</div>
      {dropping && (
        <div className="absolute inset-2 pointer-events-none bg-background/95 border-2 border-dashed border-ring rounded-lg flex flex-col items-center justify-center gap-2 text-sm">
          <Upload />
          {t('aibo.add_file_copies_to_b951b0', 'Add file copies to {{value0}}', {
            value0: title
          })}
        </div>
      )}
    </div>
  )
}
export function AiboPane(props: PaneProps): React.JSX.Element {
  const t = useTranslate()
  const { workspace } = useCatalog()
  const ready = useAreas((s) => s.ready)
  const route = areaRoute(props.entityId)
  // Re-entering a retained tab through an item link must select that item,
  // including repeated visits after a user has changed the local selection.
  const focus = useNavigation((s) => s.focus[props.entityId])
  const area = useAreas((s) => s.areas.find((item) => item.id === route?.areaId))
  if (!ready) {
    return (
      <p className="text-xs text-muted-foreground p-4">
        {t('aibo.opening_area_e2c1e8', 'Opening area…')}
      </p>
    )
  }
  if (props.entityId === SETUP_ENTITY && workspace?.id === props.worktreeId) {
    return (
      <Suspense fallback={null}>
        <SetupPage key={workspace.key} workspace={workspace} />
      </Suspense>
    )
  }
  if (
    !route ||
    !area ||
    area.archived ||
    !workspace ||
    workspace.id !== props.worktreeId ||
    !matchesArea(area, workspace)
  ) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-sm gap-3">
        <PanelRightOpen />
        {t('aibo.no_area_is_connected_to_bb35df', 'No area is connected to the current workspace.')}
        <Button size="sm" variant="outline" onClick={() => setAreaDialog({ kind: 'list' })}>
          {t('aibo.all_areas_fadba9', 'All areas')}
        </Button>
      </div>
    )
  }
  return (
    <RecoverableRenderErrorBoundary
      surface="page"
      reportAsCrash={false}
      boundaryId="aibo.area"
      resetKey={props.entityId}
      title={t('aibo.couldnt_open_this_view_8bb63f', 'Couldn’t open this view.')}
      description={t(
        'aibo.keep_working_in_another_tab_85b84b',
        'Keep working in another tab or reopen the area home.'
      )}
    >
      <AreaContent
        key={`${props.entityId}:${focus?.visit ?? 0}`}
        {...props}
        area={area}
        route={route}
        focusId={focus?.id}
      />
    </RecoverableRenderErrorBoundary>
  )
}
