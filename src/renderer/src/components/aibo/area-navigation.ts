import { create } from 'zustand'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import {
  activateAndRevealFolderWorkspaceWithOutcome,
  activateAndRevealWorktreeWithOutcome
} from '@/lib/workspace/activation/worktree-activation'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  currentWorkspaceId,
  matchWorkspace,
  workspaceCatalog,
  type WorkspaceLink
} from './area-catalog'
import { useAreas, matchesArea, updateArea, type Area } from './area-store'
import { openAiboTab } from './tabs/open'
import type { RecordKind } from './records'
import { translate } from '@/i18n/i18n'

import type { RequestOrigin } from './sessions/delegation'
import { clearPromptBuffer } from './sessions/draft-buffer'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'

export function destinationLabels(t: typeof translate) {
  return {
    get home() {
      return t('aibo.nav_home', 'Home')
    },
    get sessions() {
      return t('aibo.nav_sessions', 'Sessions')
    },
    get files() {
      return t('aibo.nav_files', 'Files')
    },
    get tickets() {
      return t('aibo.nav_tickets', 'Tickets')
    },
    get calendar() {
      return t('aibo.nav_calendar', 'Calendar')
    },
    get arcadia() {
      return t('aibo.nav_arcadia', 'Arcadia')
    },
    get channels() {
      return t('aibo.nav_channels', 'Channels')
    },
    get automation() {
      return t('aibo.nav_automation', 'Automation')
    },
    get characters() {
      return t('aibo.cast_title', 'Character studio')
    },
    get studio() {
      return t('aibo.nav_studio', 'App Studio')
    },
    get app() {
      return t('aibo.nav_my_apps', 'My apps')
    }
  } satisfies Record<
    RecordKind | 'home' | 'app' | 'studio' | 'characters' | 'files' | 'sessions',
    string
  >
}
const destinations = destinationLabels(translate)
export type Destination = keyof typeof destinations
export type AreaDialog =
  | { kind: 'new'; workspace: WorkspaceLink }
  | { kind: 'edit'; id: string }
  | { kind: 'list' }
type AreaNavigation = {
  selected: Record<string, string>
  dialog: AreaDialog | null
  focus: Record<string, { id: string; visit: number } | undefined>
}
export const useNavigation = create<AreaNavigation>(() => ({
  selected: {},
  dialog: null,
  focus: {}
}))

export function setAreaDialog(dialog: AreaDialog | null): void {
  useNavigation.setState({ dialog })
}
export function handoff(
  id: string,
  kind: 'drafts' | 'generated',
  value?: string,
  draftOrigin?: RequestOrigin
): void {
  if (kind === 'drafts' && value === undefined) {
    const current = useAreas.getState().areas.find((area) => area.id === id)
    if (current) {
      clearPromptBuffer(current)
    }
  }
  updateArea(
    id,
    kind === 'drafts'
      ? { draft: value, draftOrigin, draftKey: value ? createNonSecureContextUuid() : undefined }
      : { generated: value }
  )
}
export function areaRoute(
  entityId?: string
): { areaId: string; kind: Destination; appId?: string } | undefined {
  if (!entityId) {
    return
  }
  const [prefix, areaId, kind, appId, extra] = entityId.split('/')
  if (
    prefix !== 'aibo' ||
    !areaId ||
    !kind ||
    !Object.hasOwn(destinations, kind) ||
    extra !== undefined
  ) {
    return
  }
  if ((kind === 'app') !== Boolean(appId)) {
    return
  }
  const destination = Object.keys(destinations).find((key): key is Destination => key === kind)
  return destination ? { areaId, kind: destination, appId } : undefined
}

export function workspaceArea(
  areas: Area[],
  workspace: WorkspaceLink | undefined,
  entityId?: string,
  selected?: string
): Area | undefined {
  if (!workspace) {
    return
  }
  const matching = areas.filter((area) => !area.archived && matchesArea(area, workspace))
  return (
    matching.find((area) => area.id === areaRoute(entityId)?.areaId) ??
    matching.find((area) => area.id === selected) ??
    matching.toSorted((a, b) => (b.visitedAt ?? 0) - (a.visitedAt ?? 0))[0]
  )
}

export function openArea(id: string, kind: Destination = 'home', item?: string): void {
  const area = useAreas.getState().areas.find((candidate) => candidate.id === id)
  if (!area || area.archived) {
    return
  }
  const state = useAppStore.getState()
  const links = workspaceCatalog(state)
  const workspace = links.find((link) => matchesArea(area, link))
  if (!workspace) {
    setAreaDialog({ kind: 'edit', id })
    return
  }
  const current = matchWorkspace(
    links,
    currentWorkspaceId(state),
    state.activeWorkspaceExecutionHostId
  )
  if (current?.key !== workspace.key || state.activeView !== 'terminal') {
    const options = {
      executionHostId: workspace.host,
      providesInitialSurface: true,
      navigationIntent: 'user-open' as const
    }
    const scope = parseWorkspaceKey(workspace.id)
    const result =
      scope?.type === 'folder'
        ? activateAndRevealFolderWorkspaceWithOutcome(scope.folderWorkspaceId, options)
        : activateAndRevealWorktreeWithOutcome(workspace.id, options)
    if ('refused' in result) {
      if (!result.refused.failureNotified) {
        toast.error(
          translate(
            'aibo.couldnt_open_the_workspace_connected_74ffa2',
            'Couldn’t open the workspace connected to this area.'
          )
        )
      }
      return
    }
  }
  const after = useAppStore.getState()
  if (
    matchWorkspace(
      workspaceCatalog(after),
      currentWorkspaceId(after),
      after.activeWorkspaceExecutionHostId
    )?.key !== workspace.key
  ) {
    toast.error(
      translate(
        'aibo.try_again_when_the_workspace_179572',
        'Try again when the workspace is ready.'
      )
    )
    return
  }
  const app = kind === 'app' ? area.apps.find((app) => app.id === item) : undefined
  if (kind === 'app' && !app) {
    toast.error(translate('aibo.app_not_found_in_this_c5fea0', 'App not found in this area.'))
    return
  }
  const entityId = ['aibo', id, kind, ...(app ? [app.id] : [])].join('/')
  if (workspaceArea(useAreas.getState().areas, workspace)?.id !== area.id) {
    updateArea(area.id, { visitedAt: Date.now() })
  }
  useNavigation.setState((s) => ({
    selected: { ...s.selected, [workspace.key]: id },
    focus: {
      ...s.focus,
      [entityId]:
        item && !app ? { id: item, visit: (s.focus[entityId]?.visit ?? 0) + 1 } : undefined
    },
    dialog: null
  }))
  const label =
    app?.title ??
    (kind === 'home'
      ? `${area.title} ${destinations.home}`
      : `${destinations[kind]} · ${area.title}`)
  openAiboTab(workspace.id, entityId, label)
}
