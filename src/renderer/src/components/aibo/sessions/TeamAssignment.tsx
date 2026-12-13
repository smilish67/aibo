import { useRef, useState } from 'react'
import { Send, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { DialogCancel, DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { Area } from '../area-store'
import type { Channel, Thread } from '../records/model'
import {
  Recipient,
  RequestSummary,
  type Choice,
  type Member,
  type Delivery
} from './TeamAssignmentRows'
import { useTeamAssignment } from './use-team-assignment'

type Props = { area: Area; channel: Channel; thread: Thread }

function identity(member?: Member) {
  if (!member) {
    return
  }
  const { key, resume, resumeToken, instructions, brain, name, area, project, workspace } = member
  return JSON.stringify([
    key,
    resume,
    resumeToken,
    instructions,
    brain,
    name,
    area,
    project,
    workspace
  ])
}

function matches(member: Member, query: string) {
  const labels = [member.project, member.area, member.name, member.brain, member.workspace]
    .join(' ')
    .normalize('NFKC')
    .toLowerCase()
  return query
    .normalize('NFKC')
    .toLowerCase()
    .split(/\s+/u)
    .every((term) => labels.includes(term))
}

function AssignmentForm({ area, channel, thread }: Props) {
  const t = useTranslate()
  const { members, send, states, busy, probes } = useTeamAssignment(area, channel, thread)
  const [query, setQuery] = useState('')
  const [choices, setChoices] = useState<Choice[]>([])
  const [review, setReview] = useState<string>()
  const [result, setResult] = useState<'sending' | 'done' | 'unknown'>()
  const sending = useRef(false)
  const locked = busy || result === 'sending'
  const current = new Map(members.map((member) => [member.key, member]))
  const selected = new Map(choices.map((choice) => [choice.member.key, choice]))
  const recipients = [
    ...choices.filter((choice) => !current.has(choice.member.key)).map((choice) => choice.member),
    ...members.filter((member) => selected.has(member.key) || matches(member, query))
  ]
  const changed = (member: Member) => identity(member) !== identity(current.get(member.key))
  const blocked = choices.some(({ member }) => {
    const status = states[member.key]?.status
    return changed(member) || !current.get(member.key)?.available || (status && status !== 'failed')
  })
  const signature = () =>
    JSON.stringify([
      area.id,
      channel.id,
      channel.title,
      thread.id,
      thread.text,
      thread.file,
      thread.replies,
      choices.map(({ member, task, fresh }) => [identity(current.get(member.key)), task, fresh])
    ])
  const stale = !result && (blocked || (review !== undefined && review !== signature()))
  const canProceed = choices.length > 0 && !locked && !stale
  const delivery = (key: string): Delivery => {
    const state = states[key]
    if (result === 'unknown' && state?.status !== 'sent') {
      return { status: 'uncertain' }
    }
    if (state && (state.status !== 'sending' || locked)) {
      return state
    }
    return { status: locked ? 'sending' : 'uncertain' }
  }
  const failed = choices.filter(({ member }) => delivery(member.key).status === 'failed')

  function submit() {
    if (sending.current || !canProceed || result || !review) {
      return
    }
    sending.current = true
    setResult('sending')
    void send(
      choices.map(({ member, task, fresh }) => ({ key: member.key, task: task.trim(), fresh }))
    ).then(
      () => setResult('done'),
      () => setResult('unknown')
    )
  }

  function edit() {
    if (result) {
      setChoices(failed)
    }
    sending.current = false
    setQuery('')
    setReview(undefined)
    setResult(undefined)
  }

  const search = t('aibo.team_form_find', 'Search colleagues, projects, areas or brains')
  const count = t('aibo.team_form_count', 'Selected · {{count}}', { count: choices.length })
  return (
    <DialogContent size="review" className="h-auto" busy={result === 'sending'} scrollable>
      {probes}
      <DialogHeader>
        <DialogTitle>
          {result
            ? t('aibo.team_form_delivery', 'Delivery status')
            : review
              ? t('aibo.team_form_review', 'Review requests')
              : t('aibo.team_form_open', 'Assign to colleagues')}
        </DialogTitle>
        <DialogDescription>
          {result
            ? t(
                'aibo.team_form_followup',
                'To send a follow-up, close and reopen this dialog to review a new request.'
              )
            : t(
                'aibo.team_form_scope',
                'Each colleague receives the original post, the file name if present and their own instructions. This request excludes replies, file contents and Arcadia records.'
              )}
        </DialogDescription>
      </DialogHeader>
      {!review && (
        <Input
          type="search"
          aria-label={search}
          placeholder={search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <div
        key={result ? 'result' : review ? 'review' : 'select'}
        className="scrollbar-sleek max-h-[52vh] min-h-0 overflow-y-auto"
      >
        {!result && (
          <div className="space-y-1 pb-3">
            <p className="break-words text-xs font-medium text-muted-foreground">
              #{channel.title}
            </p>
            <p
              className={
                review
                  ? 'select-text whitespace-pre-wrap break-words text-sm'
                  : 'line-clamp-2 whitespace-pre-wrap break-words text-sm'
              }
            >
              {thread.text}
            </p>
            {thread.file && (
              <p className="break-words text-xs text-muted-foreground">
                {t('aibo.team_form_filename', 'File name only · {{title}}', {
                  title: thread.file.title
                })}
              </p>
            )}
          </div>
        )}
        {review ? (
          <div aria-live="polite">
            {choices.map((choice) => (
              <RequestSummary
                key={choice.member.key}
                choice={choice}
                state={result ? delivery(choice.member.key) : undefined}
              />
            ))}
          </div>
        ) : (
          <>
            {recipients.map((member) => {
              const choice = selected.get(member.key)
              const replaced = choice && changed(choice.member)
              return (
                <Recipient
                  key={member.key}
                  member={replaced ? choice.member : member}
                  state={states[member.key]}
                  choice={choice}
                  changed={!!replaced}
                  onChange={(next) =>
                    setChoices((previous) => {
                      if (!next) {
                        return previous.filter((item) => item.member.key !== member.key)
                      }
                      if (!previous.some((item) => item.member.key === member.key)) {
                        return [...previous, next]
                      }
                      return previous.map((item) => (item.member.key === member.key ? next : item))
                    })
                  }
                />
              )
            })}
            {!recipients.length && (
              <p role="status" className="text-sm text-muted-foreground">
                {members.length
                  ? t('aibo.team_form_nomatch', 'No matching colleagues.')
                  : t(
                      'aibo.team_form_empty',
                      'Add a colleague in an area’s Sessions tab to assign work here.'
                    )}
              </p>
            )}
          </>
        )}
      </div>
      {!result && review && (
        <DialogWarning>
          {t(
            'aibo.team_form_privacy',
            'The selected brains may send these requests to external providers. Continuing a chat keeps its earlier context.'
          )}
        </DialogWarning>
      )}
      {!result && stale && (
        <DialogError>
          {t(
            'aibo.team_form_changed',
            'The post, chat or recipients changed. Check your selection and review again.'
          )}
        </DialogError>
      )}
      <DialogFooter
        start={result ? undefined : <span className="text-xs text-muted-foreground">{count}</span>}
      >
        <DialogCancel>
          {result ? t('aibo.team_form_close', 'Close') : t('aibo.team_form_cancel', 'Cancel')}
        </DialogCancel>
        {result ? (
          failed.length > 0 &&
          !locked && (
            <Button size="sm" variant="outline" onClick={edit}>
              {t('aibo.team_form_retry', 'Review failed requests')}
            </Button>
          )
        ) : review ? (
          <>
            <Button size="sm" variant="outline" disabled={locked} onClick={edit}>
              {t('aibo.team_form_back', 'Back')}
            </Button>
            <Button size="sm" disabled={!canProceed} onClick={submit}>
              <Send />
              {t('aibo.team_form_send', 'Send to {{count}}', { count: choices.length })}
            </Button>
          </>
        ) : (
          <Button size="sm" disabled={!canProceed} onClick={() => setReview(signature())}>
            {t('aibo.team_form_review', 'Review requests')}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  )
}

export function TeamAssignment(props: Props) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="xs" variant="ghost">
          <Users />
          {t('aibo.team_form_open', 'Assign to colleagues')}
        </Button>
      </DialogTrigger>
      {open && <AssignmentForm {...props} />}
    </Dialog>
  )
}
