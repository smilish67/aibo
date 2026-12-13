import { useAppStore } from '@/store'
import {
  sendTabChangeToLayoutOwner,
  type TabChange
} from '@/store/terminals/tabs/presentation/tab-change-through-layout-owner'
import { ORCA_LAYOUT_OWNER_IS_MAIN } from '../../../../../shared/workspace-layout/layout-owner-switch'

function changeAiboTab(tabId: string, change: TabChange, local: () => void): void {
  const state = useAppStore.getState()
  const tab = state.getTab(tabId)
  if (tab?.contentType !== 'aibo') {
    return
  }
  if (!ORCA_LAYOUT_OWNER_IS_MAIN || !sendTabChangeToLayoutOwner(state, tab, change, local)) {
    local()
  }
}

export function setAiboTabTitle(tabId: string, title: string | null): void {
  changeAiboTab(
    tabId,
    (id) => ({ type: 'renameTab', kind: 'custom', tabId: id, title }),
    () => useAppStore.getState().setTabCustomLabel(tabId, title)
  )
}

export function setAiboTabColor(tabId: string, color: string | null): void {
  changeAiboTab(
    tabId,
    (id) => ({ type: 'setTabProps', tabId: id, color }),
    () => useAppStore.getState().setUnifiedTabColor(tabId, color)
  )
}
