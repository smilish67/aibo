import { useReadings } from '../records/document-cache'
import { ArrowUpRight, Inbox } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { destinationLabels, openArea } from '../area-navigation'
import { useAreas } from '../area-store'
import { IconAction } from '../home/HomeControls'
import { useToday } from '../records/use-today'
import { collectSections, inboxIndex, sections, type Entry, type Section } from './entries'
import { openQuestion, useQuestions } from './questions'

function Results({
  title,
  rows,
  onPick
}: {
  title: string
  rows: Entry[]
  onPick: (entry: Entry) => void
}) {
  const t = useTranslate()
  const destinations = destinationLabels(t)
  const [limit, setLimit] = useState(10)
  return (
    <section aria-label={title}>
      <h3 className="px-2 py-1 text-xs font-medium text-muted-foreground">
        {title} <span className="tabular-nums">{rows.length}</span>
      </h3>
      {rows.slice(0, limit).map((row) => (
        <Button
          key={row.key}
          variant="ghost-inset"
          size="sm"
          className="h-auto min-h-10 w-full min-w-0 justify-start text-left"
          onClick={() => onPick(row)}
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{row.title}</span>
            <span className="truncate text-xs font-normal text-muted-foreground">
              {row.location} · {destinations[row.kind]}
            </span>
          </span>
          {row.detail && (
            <span className="max-w-2/5 truncate text-xs font-normal tabular-nums text-muted-foreground">
              {row.detail}
            </span>
          )}
          <ArrowUpRight />
        </Button>
      ))}
      {rows.length > limit && (
        <Button variant="ghost-muted" size="sm" onClick={() => setLimit((n) => n + 25)}>
          {t('aibo.inbox_more', 'Show more')}
        </Button>
      )}
    </section>
  )
}

function InboxContents({ close }: { close: () => void }) {
  const t = useTranslate()
  const destinations = destinationLabels(t)
  const areas = useAreas((state) => state.areas)
  const channels = useAreas((state) => state.channels)
  const today = useToday()
  const readings = useReadings()
  const questions = useQuestions(areas)
  const [query, setQuery] = useState('')
  const untitled = t('aibo.inbox_untitled', 'Untitled draft')
  const index = useMemo(
    () => inboxIndex(areas, channels, today, untitled, readings),
    [areas, channels, today, untitled, readings]
  )
  const groups = useMemo(() => collectSections(index, questions, query), [index, questions, query])
  const labels: Record<Section, string> = {
    questions: t('aibo.inbox_questions', 'Questions awaiting your answer in this workspace'),
    impact: t('aibo.impact_inbox', 'Changes that may affect the outcome'),
    changes: t('aibo.inbox_changes', 'Changes in linked channels'),
    overdue: t('aibo.inbox_overdue', 'Overdue tickets'),
    today: t('aibo.inbox_today', 'Tickets due today'),
    drafts: t('aibo.inbox_drafts', 'Arcadia drafts to review'),
    schedule: t('aibo.inbox_schedule', 'Today and upcoming'),
    areas: t('aibo.inbox_areas', 'Areas'),
    tickets: destinations.tickets,
    decisions: t('aibo.inbox_decisions', 'Confirmed Arcadia records'),
    people: t('aibo.inbox_people', 'Colleagues'),
    sessions: destinations.sessions,
    dispatches: t('aibo.inbox_dispatches', 'Delegated work'),
    files: destinations.files,
    channels: destinations.channels,
    calendar: destinations.calendar,
    automation: destinations.automation,
    app: destinations.app
  }
  const prompt = t('aibo.inbox_find', 'Search projects, areas, colleagues, records and filenames')
  const pick = (entry: Entry) => {
    close()
    if (entry.session && openQuestion(entry.session)) {
      return
    }
    openArea(entry.areaId, entry.kind, entry.item)
  }
  return (
    <>
      <Input
        type="search"
        aria-label={prompt}
        placeholder={prompt}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div
        key={query.trim()}
        className="scrollbar-sleek min-h-0 max-h-[55vh] space-y-3 overflow-y-auto"
      >
        {!groups.size && (
          <p role="status" className="py-5 text-center text-sm text-muted-foreground">
            {query.trim()
              ? t('aibo.inbox_no_results', 'No matches. Try a name or title.')
              : t(
                  'aibo.inbox_empty',
                  'Nothing needs attention. Search to open another area or file.'
                )}
          </p>
        )}
        {sections.map((key) => {
          const rows = groups.get(key)
          return rows && <Results key={key} title={labels[key]} rows={rows} onPick={pick} />
        })}
      </div>
    </>
  )
}

export function AiboInbox(): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const title = t('aibo.inbox_title', 'Inbox and search')
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <IconAction label={title} variant="ghost">
          <Inbox />
        </IconAction>
      </DialogTrigger>
      <DialogContent size="list" showCloseButton scrollable>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t(
              'aibo.inbox_scope',
              'Search across all areas in this profile. Archived areas and message bodies are excluded.'
            )}
          </DialogDescription>
        </DialogHeader>
        {open && <InboxContents close={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  )
}
