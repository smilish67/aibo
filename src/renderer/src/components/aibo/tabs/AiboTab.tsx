import { LayoutGrid } from 'lucide-react'
import SortableTab from '@/components/tab-bar/terminal-tabs/SortableTab'
import type { SortableTabProps } from '@/components/tab-bar/terminal-tabs/sortable-tab-props'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { setAiboTabTitle, setAiboTabColor } from './presentation'

type AiboTabProps = Omit<
  SortableTabProps,
  'tab' | 'agent' | 'isExpanded' | 'onToggleExpand' | 'onSetCustomTitle' | 'onSetTabColor'
> & { tab: Tab }

export function AiboTab({ tab, ...props }: AiboTabProps): React.JSX.Element {
  return (
    <SortableTab
      {...props}
      tab={{
        id: tab.id,
        worktreeId: tab.worktreeId,
        title: tab.label,
        customTitle: tab.customLabel,
        color: tab.color
      }}
      agent={null}
      signalTitle=""
      isExpanded={false}
      onToggleExpand={() => {}}
      canSplitTerminal={false}
      canContinueInTerminal={false}
      onSetCustomTitle={setAiboTabTitle}
      onSetTabColor={setAiboTabColor}
      identityIcon={<LayoutGrid className="size-3" />}
      identityDetail="아이보"
    />
  )
}
