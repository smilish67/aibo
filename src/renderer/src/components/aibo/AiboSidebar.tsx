import { lazy, Suspense, useState } from 'react'
import {
  AppWindow,
  SlidersHorizontal,
  CalendarDays,
  ContactRound,
  ChevronDown,
  ChevronRight,
  Hash,
  House,
  LibraryBig,
  PanelsTopLeft,
  Plus,
  Settings2,
  Shapes,
  SquareStack
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { openWorkspaceCreationComposerWithTourHandoff } from '@/components/contextual-tours/workspace-creation-tour-handoff'
import { SETUP_ENTITY } from '../../../../shared/aibo/setup'
import { openAiboTab } from './tabs/open'
import { useCatalog } from './area-catalog'
import {
  areaRoute,
  destinationLabels,
  openArea,
  useNavigation,
  workspaceArea,
  setAreaDialog,
  type Destination
} from './area-navigation'
import { matchesArea, useAreas, createArea } from './area-store'
import { GuideButton } from './guide/GuideHost'
import { AiboInbox } from './inbox/AiboInbox'
import { CompanionDock } from './companion/CompanionSlots'
import { pendingReviews } from './records/citation'
import { useTranslate } from '@/i18n/use-translate'

const PinnedCharacter = lazy(() => import('./characters/PinnedCharacter'))

export default function AiboSidebar(): React.JSX.Element | null {
  const t = useTranslate()
  const destinations = destinationLabels(t)
  const { links, workspace, currentTab } = useCatalog()
  const areas = useAreas((s) => s.areas)
  const channels = useAreas((s) => s.channels)
  const ready = useAreas((s) => s.ready)
  const [folded, setFolded] = useState(false)
  const selected = useNavigation((s) => (workspace ? s.selected[workspace.key] : undefined))
  const route = areaRoute(currentTab?.contentType === 'aibo' ? currentTab.entityId : undefined)
  const active = workspaceArea(
    areas,
    workspace,
    currentTab?.contentType === 'aibo' ? currentTab.entityId : undefined,
    selected
  )
  const related = areas.filter((a) => a.projectId === workspace?.projectId && !a.archived)
  if (!ready) {
    return null
  }
  const open = (kind: Destination): void => {
    if (active) {
      openArea(active.id, kind, kind === 'calendar' || kind === 'arcadia' ? 'all' : undefined)
      return
    }
    if (workspace) {
      openArea(createArea(workspace, workspace.project).id, kind)
      return
    }
    if (areas.length) {
      setAreaDialog({ kind: 'list' })
      return
    }
    if (links.length) {
      openArea(createArea(links[0], links[0].project).id, kind)
      return
    }
    if (useAppStore.getState().repos.length) {
      openWorkspaceCreationComposerWithTourHandoff()
    } else {
      useAppStore.getState().openModal('add-repo')
    }
  }
  return (
    <section
      aria-label={t('aibo.aibo_areas_3b225c', 'Aibo areas')}
      className="shrink-0 mx-2 py-1.5 border-b border-sidebar-border space-y-0.5"
    >
      <div className="flex gap-0.5 items-center">
        <Button
          size="sm"
          variant={route?.kind === 'home' ? 'secondary' : 'ghost'}
          className="justify-start flex-1 min-w-0 shrink h-7"
          onClick={() => open('home')}
        >
          <House />
          <span className="truncate">
            {workspace
              ? t('aibo.area_home_a9cee5', 'Area home')
              : t('aibo.aibo_home_f2da1c', 'Aibo home')}
          </span>
        </Button>
        <AiboInbox />
        {(
          [
            ['channels', Hash],
            ['calendar', CalendarDays],
            ['arcadia', LibraryBig],
            ['studio', Shapes]
          ] as const
        ).map(([kind, Icon]) => (
          <Tooltip key={kind}>
            <TooltipTrigger asChild>
              <Button
                size="icon-toolbar"
                variant={route?.kind === kind ? 'secondary' : 'ghost'}
                aria-label={destinations[kind]}
                data-current={route?.kind === kind}
                onClick={() => open(kind)}
              >
                <Icon />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{destinations[kind]}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      {workspace && (
        <Button
          size="sm"
          variant={
            currentTab?.contentType === 'aibo' && currentTab.entityId === SETUP_ENTITY
              ? 'secondary'
              : 'ghost'
          }
          className="w-full min-w-0 justify-start"
          onClick={() => openAiboTab(workspace.id, SETUP_ENTITY, 'Aibo')}
        >
          <SlidersHorizontal />
          <span className="truncate">{t('aibo.setup_title', 'Set up Aibo')}</span>
        </Button>
      )}
      <GuideButton />
      <Button
        variant={route?.kind === 'characters' ? 'secondary' : 'ghost'}
        size="sm"
        className="min-w-0 w-full justify-start"
        onClick={() => open('characters')}
      >
        <ContactRound />
        <span className="truncate">{destinations.characters}</span>
      </Button>
      {active?.companionId && route?.kind !== 'characters' && (
        <Suspense fallback={null}>
          <PinnedCharacter key={active.id} area={active} />
        </Suspense>
      )}
      {(workspace || areas.length > 0) && (
        <div className="flex items-center">
          <Button
            variant="ghost-muted"
            size="toolbar"
            className="flex-1 shrink min-w-0 justify-start"
            aria-expanded={!folded}
            onClick={() => setFolded(!folded)}
          >
            {folded ? <ChevronRight /> : <ChevronDown />}
            <span className="truncate">{workspace?.project ?? t('aibo.area_2e6320', 'Area')}</span>
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={t('aibo.all_areas_fadba9', 'All areas')}
                onClick={() => setAreaDialog({ kind: 'list' })}
              >
                <SquareStack />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('aibo.all_areas_fadba9', 'All areas')}</TooltipContent>
          </Tooltip>
          {workspace && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t('aibo.new_area_654cef', 'New area')}
                  onClick={() => setAreaDialog({ kind: 'new', workspace })}
                >
                  <Plus />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">{t('aibo.new_area_654cef', 'New area')}</TooltipContent>
            </Tooltip>
          )}
        </div>
      )}
      {!folded && (
        <div className="worktree-sidebar-scrollbar max-h-[28vh] overflow-y-auto">
          {related.map((area) => {
            const connected = links.some((link) => matchesArea(area, link))
            const reviews = pendingReviews(area.records, channels)
            return (
              <div key={area.id}>
                <div className="flex items-center">
                  <Button
                    size="sm"
                    variant={active?.id === area.id ? 'secondary' : 'ghost'}
                    className="min-w-0 shrink flex-1 justify-start h-7"
                    data-current={active?.id === area.id}
                    onClick={() => openArea(area.id)}
                  >
                    <PanelsTopLeft className="size-3.5 text-muted-foreground" />
                    <span className="truncate">{area.title}</span>
                    {reviews.length > 0 && (
                      <span
                        className="text-xs text-muted-foreground"
                        aria-label={t(
                          'aibo.new_evidence_to_review_737ba2',
                          'New evidence to review'
                        )}
                      >
                        {reviews.length}
                      </span>
                    )}
                    {!connected && (
                      <span className="text-xs text-muted-foreground">
                        {t('aibo.connect_52b7ec', 'Connect')}
                      </span>
                    )}
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={t('aibo.settings_b25a86', '{{value0}} settings', {
                      value0: area.title
                    })}
                    onClick={() => setAreaDialog({ kind: 'edit', id: area.id })}
                  >
                    <Settings2 />
                  </Button>
                </div>
                <div className="ml-5">
                  {area === active &&
                    reviews.map((item) => (
                      <Button
                        key={item.id}
                        variant="ghost"
                        size="toolbar"
                        className="w-full justify-start"
                        onClick={() => openArea(area.id, item.kind, item.id)}
                      >
                        <span className="truncate">
                          {t('aibo.new_evidence_5151f8', 'New evidence ·')} {item.title}
                        </span>
                      </Button>
                    ))}
                  {area === active &&
                    area.apps.map((app) => (
                      <Button
                        variant={route?.appId === app.id ? 'secondary' : 'ghost'}
                        size="toolbar"
                        key={app.id}
                        className="justify-start w-full"
                        data-current={route?.appId === app.id}
                        onClick={() => openArea(area.id, 'app', app.id)}
                      >
                        <AppWindow className="size-3.5 text-muted-foreground" />
                        <span className="truncate">{app.title}</span>
                      </Button>
                    ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <CompanionDock />
    </section>
  )
}
