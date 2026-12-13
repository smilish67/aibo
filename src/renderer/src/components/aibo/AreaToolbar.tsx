import { ChevronDown, Globe, House, Shapes, Terminal, ContactRound } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { openNewTerminalTabInWorkspace } from '@/store/terminals/tabs/creation/terminal-active-workspace-creation'
import { destinationLabels, openArea, type areaRoute } from './area-navigation'
import type { Area } from './area-store'
import { homeKinds, IconAction } from './home/HomeControls'
import { useTranslate } from '@/i18n/use-translate'

type PaneProps = { entityId: string; worktreeId: string }
type Route = NonNullable<ReturnType<typeof areaRoute>>
const tools = [
  'home',
  'sessions',
  'files',
  'tickets',
  'calendar',
  'arcadia',
  'channels',
  'automation',
  'studio',
  'characters'
] as const

export function AreaToolbar({
  area,
  route,
  entityId,
  worktreeId
}: PaneProps & { area: Area; route: Route }): React.JSX.Element {
  const t = useTranslate()
  const destinations = destinationLabels(t)
  const split = async (browser: boolean): Promise<void> => {
    const state = useAppStore.getState()
    const group = state.unifiedTabsByWorktree[worktreeId]?.find(
      (tab) => tab.contentType === 'aibo' && tab.entityId === entityId
    )?.groupId
    if (!group) {
      return
    }
    try {
      await (browser
        ? state.openNewBrowserTabInActiveWorkspace(group, 'right')
        : openNewTerminalTabInWorkspace(useAppStore.getState, worktreeId, undefined, {
            sourceGroupId: group,
            splitDirection: 'right'
          }))
    } catch {
      toast.error(
        t('aibo.couldnt_open_a_split_pane_e21de7', 'Couldn’t open a split pane on the right.')
      )
    }
  }
  return (
    <nav
      aria-label={t('aibo.tools_c43cf5', '{{value0}} tools', { value0: area.title })}
      className="@container/area-tools flex items-center gap-0.5 px-2 border-b h-10 shrink-0"
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="toolbar" className="mr-auto @sm/area-tools:hidden">
            {destinations[route.kind]}
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {tools.map((kind) => (
            <DropdownMenuItem key={kind} onSelect={() => openArea(area.id, kind)}>
              {destinations[kind]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="hidden @sm/area-tools:flex items-center min-w-0 mr-auto gap-0.5">
        {tools.map((kind) => {
          const Icon =
            kind === 'characters'
              ? ContactRound
              : kind === 'home'
                ? House
                : kind === 'studio'
                  ? Shapes
                  : homeKinds[kind].icon
          return (
            <Tooltip key={kind}>
              <TooltipTrigger asChild>
                <Button
                  aria-label={destinations[kind]}
                  size="toolbar"
                  variant={kind === route.kind ? 'secondary' : 'ghost-muted'}
                  data-current={kind === route.kind}
                  onClick={() => openArea(area.id, kind)}
                >
                  <Icon className="size-3.5" />
                  <span className="hidden @5xl/area-tools:inline">{destinations[kind]}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">{destinations[kind]}</TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      <IconAction
        label={t('aibo.open_browser_on_the_right_89ac76', 'Open browser on the right')}
        onClick={() => void split(true)}
      >
        <Globe />
      </IconAction>
      <IconAction
        label={t('aibo.open_terminal_on_the_right_f3b49a', 'Open terminal on the right')}
        onClick={() => void split(false)}
      >
        <Terminal />
      </IconAction>
    </nav>
  )
}
