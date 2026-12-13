import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { Choice, Field } from './controls'
import { newTicket, ticketStatuses, ticketStatusOrder, type Ticket } from './model'

export function TicketStatusSelect({
  value,
  onChange
}: {
  value: Ticket['status']
  onChange: (status: Ticket['status']) => void
}) {
  const t = useTranslate()
  return (
    <Choice
      label={t('aibo.status_292697', 'Status')}
      value={value}
      items={ticketStatusOrder.map((status) => [status, ticketStatuses[status]])}
      onChange={onChange}
    />
  )
}

export function TicketEdit({
  item,
  onSave,
  onCancel
}: {
  item?: Ticket
  onSave: (ticket: Ticket) => void
  onCancel: () => void
}) {
  const t = useTranslate()
  const [draft, setDraft] = useState(() => item ?? newTicket(''))
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (draft.title.trim()) {
          onSave({ ...draft, title: draft.title.trim() })
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          onCancel()
        }
      }}
    >
      <Field label={t('aibo.ticket_title_d2a500', 'Ticket title')}>
        <Input
          variant="name"
          required
          placeholder={t('aibo.what_needs_to_be_done_3a9405', 'What needs to be done?')}
          value={draft.title}
          maxLength={300}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('aibo.status_292697', 'Status')}>
          <TicketStatusSelect
            value={draft.status}
            onChange={(status) => setDraft({ ...draft, status })}
          />
        </Field>
        <Field label={t('aibo.due_date_7484df', 'Due date')}>
          <Input
            className="h-8"
            type="date"
            max="9999-12-31"
            value={draft.due ?? ''}
            onChange={(e) => setDraft({ ...draft, due: e.target.value || undefined })}
          />
        </Field>
        <Field label={t('aibo.assignee_fc12d1', 'Assignee')}>
          <Input
            className="h-8"
            maxLength={100}
            value={draft.owner}
            placeholder={t('aibo.name_9aa18e', 'Name')}
            onChange={(e) => setDraft({ ...draft, owner: e.target.value })}
          />
        </Field>
      </div>
      <Field label={t('aibo.description_841964', 'Description')}>
        <Textarea
          rows={6}
          aria-label={t('aibo.description_841964', 'Description')}
          value={draft.details}
          placeholder={t(
            'aibo.acceptance_criteria_and_items_to_616b3f',
            'Acceptance criteria and items to check'
          )}
          onChange={(e) => setDraft({ ...draft, details: e.target.value })}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t('aibo.cancel_19b2d1', 'Cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={!draft.title.trim()}>
          {item ? t('aibo.save_1f1712', 'Save') : t('aibo.create_ticket_21c02b', 'Create ticket')}
        </Button>
      </div>
    </form>
  )
}
