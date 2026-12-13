import { useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { Field } from './controls'
import { newId, type RecordsViewProps } from './model'
import { noteTaskTitle, type NoteTaskSource } from './note-task'
import { saveNoteTask } from './save-note-task'

type Draft = {
  areaId: string
  source: NoteTaskSource
  ticketId: string
  title: string
  due: string
  details: string
}

type Result = Awaited<ReturnType<typeof saveNoteTask>>

export function NoteTaskForm({
  source,
  view
}: {
  source?: NoteTaskSource
  view: RecordsViewProps
}) {
  const t = useTranslate()
  const [draft, setDraft] = useState<Draft>()
  const [status, setStatus] = useState<Exclude<Result, 'saved'> | 'pending'>()
  const locked = useRef(false)
  const pending = status === 'pending'
  const spinning = useDeferredPending(pending)
  const action = t('aibo.note_task_create', 'Create follow-up ticket')
  const longTitle = (draft?.title.length ?? 0) > 300
  const stale =
    status === 'stale' ||
    (draft &&
      (draft.areaId !== view.areaId ||
        draft.source.key !== source?.key ||
        draft.source.noteId !== source.noteId ||
        draft.source.version !== source.version))

  function toggle(open: boolean) {
    if (locked.current) {
      return
    }
    setStatus(undefined)
    setDraft(
      open && source
        ? {
            source,
            areaId: view.areaId,
            ticketId: newId(),
            title: noteTaskTitle(view.records, source),
            due: '',
            details: ''
          }
        : undefined
    )
  }

  function change(fields: Partial<Pick<Draft, 'title' | 'due' | 'details'>>) {
    if (draft && !locked.current && !stale) {
      setStatus(undefined)
      setDraft({ ...draft, ...fields })
    }
  }

  async function submit() {
    if (!draft || locked.current || stale || status || longTitle || !draft.title.trim()) {
      return
    }
    locked.current = true
    setStatus('pending')
    const { title, due, details } = draft
    const result = await saveNoteTask(
      view,
      draft.source,
      { title, due: due || undefined, details },
      draft.ticketId
    ).catch(() => 'unconfirmed' as const)
    locked.current = result === 'unconfirmed'
    if (result === 'saved' || result === 'unconfirmed') {
      setDraft(undefined)
    }
    setStatus(result === 'saved' ? undefined : result)
  }

  if (status === 'unconfirmed') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-destructive" role="alert">
          {t(
            'aibo.note_task_unconfirmed',
            'Couldn’t confirm the save. Check your tickets before creating another.'
          )}
        </p>
        <Button type="button" variant="outline" size="xs" onClick={() => view.onOpen('tickets')}>
          {t('aibo.note_task_check', 'Check tickets')}
        </Button>
      </div>
    )
  }
  if (!draft && !source) {
    return (
      <p className="text-xs text-muted-foreground">
        {t('aibo.map_missing', 'This version is no longer available in this area.')}
      </p>
    )
  }
  const error = stale
    ? t('aibo.note_task_stale', 'Close this form and check the area and approved version again.')
    : status === 'duplicate'
      ? t(
          'aibo.note_task_duplicate',
          'This ticket already exists. Check the follow-up list or edit the ticket details.'
        )
      : longTitle || status === 'invalid'
        ? t('aibo.note_task_invalid', 'Use a title of up to 300 characters and check the due date.')
        : undefined
  return (
    <Popover open={!!draft} onOpenChange={toggle}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          {t('aibo.note_task_version', 'Approved version {{version}}', {
            version: draft?.source.version ?? source?.version
          })}
        </span>
        <PopoverTrigger asChild>
          <Button type="button" size="xs" variant="outline" disabled={pending}>
            <Plus />
            {action}
          </Button>
        </PopoverTrigger>
      </div>
      {draft && (
        <PopoverContent
          align="end"
          tone="panel"
          aria-label={action}
          className="w-96 max-w-[calc(100vw-2rem)]"
        >
          <form
            className="scrollbar-sleek max-h-[var(--radix-popover-content-available-height)] space-y-3 overflow-y-auto p-3"
            aria-label={action}
            aria-busy={pending}
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'aibo.note_task_scope',
                'Links to approved version {{version}}. The record text, evidence and files stay in Arcadia.',
                { version: draft.source.version }
              )}
            </p>
            <fieldset className="min-w-0 space-y-3" disabled={pending || stale}>
              <Field label={t('aibo.ticket_title_d2a500', 'Ticket title')}>
                <Input
                  required
                  value={draft.title}
                  maxLength={300}
                  className="h-8"
                  placeholder={t('aibo.what_needs_to_be_done_3a9405', 'What needs to be done?')}
                  aria-invalid={longTitle || (!!draft.title && !draft.title.trim())}
                  onChange={(event) => change({ title: event.target.value })}
                />
              </Field>
              <Field label={t('aibo.note_task_due', 'Due date (optional)')}>
                <Input
                  type="date"
                  max="9999-12-31"
                  value={draft.due}
                  className="h-8"
                  onChange={(event) => change({ due: event.target.value })}
                />
              </Field>
              <Field label={t('aibo.note_task_details', 'Description (optional)')}>
                <Textarea
                  rows={2}
                  value={draft.details}
                  onChange={(event) => change({ details: event.target.value })}
                />
              </Field>
            </fieldset>
            {error && !pending && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => toggle(false)}
              >
                {t('aibo.cancel_19b2d1', 'Cancel')}
              </Button>
              <Button type="submit" size="sm" disabled={pending || !!error || !draft.title.trim()}>
                {spinning ? <LoadingSpinner className="size-4" /> : <Plus />}
                {t('aibo.create_ticket_21c02b', 'Create ticket')}
              </Button>
            </div>
          </form>
        </PopoverContent>
      )}
    </Popover>
  )
}
