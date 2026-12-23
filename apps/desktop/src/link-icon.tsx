import {
  CircleDot,
  FileText,
  FolderClosed,
  Hash,
  LayoutGrid,
  MessageSquare,
  Newspaper,
  Settings2,
  SquareTerminal
} from 'lucide-react'
import type { AssistantLink } from '@aibo/protocol'

const icons: Partial<Record<AssistantLink['kind'], typeof FileText>> = {
  issue: CircleDot,
  channel: Hash,
  thread: MessageSquare,
  document: FileText,
  report: Newspaper,
  project: FolderClosed,
  area: SquareTerminal,
  settings: Settings2
}
export function LinkIcon({ kind }: { kind: AssistantLink['kind'] }) {
  const Icon = icons[kind] ?? LayoutGrid
  return <Icon aria-hidden="true" />
}
