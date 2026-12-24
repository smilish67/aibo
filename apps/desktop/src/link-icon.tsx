import {
  AppWindow,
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
import type { Lead } from './shared'

const icons: Partial<Record<Lead['kind'], typeof FileText>> = {
  issue: CircleDot,
  channel: Hash,
  thread: MessageSquare,
  document: FileText,
  report: Newspaper,
  project: FolderClosed,
  area: SquareTerminal,
  settings: Settings2,
  tab: AppWindow
}
export function LinkIcon({ kind }: { kind: Lead['kind'] }) {
  const Icon = icons[kind] ?? LayoutGrid
  return <Icon aria-hidden="true" />
}
