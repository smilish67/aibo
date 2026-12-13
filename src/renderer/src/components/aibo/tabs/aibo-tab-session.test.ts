import { afterEach, expect, it } from 'vitest'
import { anyMountedWorktreeHasLayout } from '@/components/terminal/workspace-mounting/split-group-mount'
import { buildWorkspaceSessionPayload } from '@/lib/workspace/persistence/workspace-session'
import { handleSwitchTabAcrossAllTypes } from '@/lib/workspace/tabs/ipc-tab-switch'
import { useAppStore } from '@/store'
import { workspaceSessionStateSchema } from '../../../../../shared/workspace-session/workspace-session-schema'
import { openAiboTab } from './open'

const first = 'folder:first'
const second = 'folder:second'
const home = 'aibo/2aa4b5f8-400f-46ee-a5b1-937405208eca/home'
const app = 'aibo/2aa4b5f8-400f-46ee-a5b1-937405208eca/app/e7e1604e-d72a-49ad-be99-70f01fb29883'
const { getState, setState, getInitialState } = useAppStore

afterEach(() => setState(getInitialState(), true))

it('restores an Aibo-only split and focuses its existing tab without creating a terminal', () => {
  setState({ activeWorktreeId: first, activeWorkspaceExecutionHostId: 'local' })
  openAiboTab(first, home, '홈')
  const homeTab = getState().getActiveTab(first)!
  openAiboTab(first, app, '내 앱')
  const appTab = getState().getActiveTab(first)!
  expect(handleSwitchTabAcrossAllTypes(1)).toBe(true)
  expect(getState().getActiveTab(first)?.id).toBe(homeTab.id)
  expect(
    getState().dropUnifiedTab(appTab.id, { groupId: homeTab.groupId, splitDirection: 'right' })
  ).toBe(true)
  openAiboTab(first, home, '홈')

  const session = workspaceSessionStateSchema.parse(
    JSON.parse(JSON.stringify(buildWorkspaceSessionPayload(getState())))
  )
  expect(session.activeTabTypeByWorktree?.[first]).toBe('aibo')
  setState(getInitialState(), true)
  setState({ activeWorktreeId: first, activeWorkspaceExecutionHostId: 'local' })
  getState().hydrateTabsSession(session, { additionalValidWorkspaceKeys: [first] })
  expect(getState().reconcileWorktreeTabModel(first)).toEqual({
    renderableTabCount: 2,
    activeRenderableTabId: homeTab.id
  })
  const restored = getState()
  expect(restored.tabsByWorktree[first] ?? []).toEqual([])
  expect(restored.layoutByWorktree[first].type).toBe('split')
  expect(
    anyMountedWorktreeHasLayout(
      [first],
      new Set([first]),
      restored.layoutByWorktree,
      restored.groupsByWorktree,
      restored.activeGroupIdByWorktree
    )
  ).toBe(true)
  openAiboTab(first, app, '이름 변경')
  expect(getState().getActiveTab(first)).toMatchObject({
    id: appTab.id,
    entityId: app,
    label: '이름 변경',
    executionHostId: 'local'
  })
  expect(getState().unifiedTabsByWorktree[first]).toHaveLength(2)
  getState().closeUnifiedTab(appTab.id)
  expect(getState().layoutByWorktree[first].type).toBe('leaf')
  expect(getState().getActiveTab(first)?.entityId).toBe(home)
  expect(getState().activeTabType).toBe('aibo')
})

it('scopes the same entity to the active worktree and its execution host', () => {
  setState({ activeWorktreeId: first, activeWorkspaceExecutionHostId: 'local' })
  openAiboTab(second, home, '홈')
  expect(getState().unifiedTabsByWorktree[second]).toBeUndefined()
  openAiboTab(first, home, '홈')
  const firstTab = getState().getActiveTab(first)!
  setState({ activeWorktreeId: second })
  openAiboTab(second, home, '홈')
  expect(getState().getActiveTab(second)?.id).not.toBe(firstTab.id)
  setState({ activeWorktreeId: first, activeWorkspaceExecutionHostId: 'ssh:other' })
  openAiboTab(first, home, '원격 홈')
  expect(getState().getActiveTab(first)?.executionHostId).toBe('ssh:other')
  setState({ activeWorkspaceExecutionHostId: 'local' })
  openAiboTab(first, home, '홈')
  expect(getState().getActiveTab(first)?.id).toBe(firstTab.id)
  expect(getState().unifiedTabsByWorktree[first]).toHaveLength(2)
  expect(getState().unifiedTabsByWorktree[second]).toHaveLength(1)
})
