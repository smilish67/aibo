import { translate } from '@/i18n/i18n'
import {
  AppWindow,
  BookOpen,
  CalendarDays,
  FileText,
  FolderOpen,
  Hash,
  Heading2,
  ListChecks,
  MessagesSquare,
  Workflow,
  type LucideIcon
} from 'lucide-react'
import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { HomeKind } from './home-layout'

export const homeKinds: Record<HomeKind, { name: string; icon: LucideIcon }> = {
  sessions: {
    get name() {
      return translate('aibo.nav_sessions', 'Sessions')
    },
    icon: MessagesSquare
  },
  tickets: {
    get name() {
      return translate('aibo.nav_tickets', 'Tickets')
    },
    icon: ListChecks
  },
  arcadia: {
    get name() {
      return translate('aibo.nav_arcadia', 'Arcadia')
    },
    icon: BookOpen
  },
  files: {
    get name() {
      return translate('aibo.nav_files', 'Files')
    },
    icon: FolderOpen
  },
  calendar: {
    get name() {
      return translate('aibo.nav_schedule', 'Schedule')
    },
    icon: CalendarDays
  },
  channels: {
    get name() {
      return translate('aibo.nav_channels', 'Channels')
    },
    icon: Hash
  },
  automation: {
    get name() {
      return translate('aibo.nav_automation', 'Automation')
    },
    icon: Workflow
  },
  heading: {
    get name() {
      return translate('aibo.nav_heading', 'Heading')
    },
    icon: Heading2
  },
  note: {
    get name() {
      return translate('aibo.nav_note', 'Note')
    },
    icon: FileText
  },
  app: {
    get name() {
      return translate('aibo.nav_my_apps', 'My apps')
    },
    icon: AppWindow
  }
}

export function IconAction({
  label,
  ...props
}: ComponentProps<typeof Button> & { label: string }): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          aria-label={label}
          variant="ghost-muted"
          size="icon-toolbar"
          {...props}
        />
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
