import { Checkbox } from '@/components/ui/checkbox'
import { DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { Textarea } from '@/components/ui/textarea'
import { ModelNotice } from '../colleagues/ModelNotice'
import { useTranslate } from '@/i18n/use-translate'
import type { useTeamAssignment } from './use-team-assignment'

type Assignment = ReturnType<typeof useTeamAssignment>
export type Member = Assignment['members'][number]
export type Delivery = Assignment['states'][string]
export type Choice = { member: Member; task: string; fresh: boolean }

function Identity({ member }: { member: Member }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 break-words">
      <span className="text-sm font-medium">
        {member.name} · {member.brain}
      </span>
      <span className="text-xs text-muted-foreground">
        {member.project} / {member.area}
        {member.workspace && member.workspace !== member.area && member.workspace !== member.project
          ? ` · ${member.workspace}`
          : ''}
      </span>
    </span>
  )
}

function DeliveryStatus({ state }: { state: Delivery }) {
  const t = useTranslate()
  if (state.status === 'failed') {
    return (
      <DialogError>
        {t('aibo.team_form_failed', 'Could not send')} {state.reason}
      </DialogError>
    )
  }
  if (state.status === 'uncertain') {
    return (
      <DialogWarning>
        {t(
          'aibo.team_form_uncertain',
          'Delivery unconfirmed. Check the chat before sending again.'
        )}{' '}
        {state.reason}
      </DialogWarning>
    )
  }
  return (
    <p className="text-xs text-muted-foreground">
      {state.status === 'sending'
        ? t('aibo.team_form_sending', 'Sending…')
        : t('aibo.team_form_sent', 'Sent')}
    </p>
  )
}

export function Recipient({
  member,
  choice,
  state,
  changed,
  onChange
}: {
  member: Member
  choice?: Choice
  state?: Delivery
  changed: boolean
  onChange: (next?: Choice) => void
}) {
  const t = useTranslate()
  const locked = !member.available || (state && state.status !== 'failed')
  const instruction = t('aibo.team_form_extra', 'Additional instructions for {{name}} (optional)', {
    name: member.name
  })
  return (
    <div className="space-y-2 border-b py-3 last:border-0">
      <label className="flex min-w-0 items-start gap-2">
        <Checkbox
          checked={!!choice}
          disabled={!choice && locked}
          onCheckedChange={(checked) =>
            onChange(
              checked === true
                ? { member, task: '', fresh: !member.resume || !!member.chatModel }
                : undefined
            )
          }
        />
        <Identity member={member} />
      </label>
      {state && <DeliveryStatus state={state} />}
      {changed ? (
        <DialogWarning>
          {t(
            'aibo.team_form_reselect',
            'This selection changed. Remove it and select an available colleague again.'
          )}
        </DialogWarning>
      ) : !member.available && !state ? (
        <p className="pl-6 text-xs text-muted-foreground">
          {member.reason || t('aibo.team_form_unavailable', 'Unavailable')}
        </p>
      ) : null}
      {choice && !locked && !changed && (
        <div className="space-y-2 pl-6">
          {member.resume ? (
            <>
              <p className="break-words text-xs text-muted-foreground">
                {t('aibo.team_form_existing', 'Existing chat · {{title}}', {
                  title: member.resume
                })}
              </p>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={choice.fresh}
                  onCheckedChange={(value) => onChange({ ...choice, fresh: value === true })}
                />
                {t('aibo.team_form_fresh', 'Start a new chat')}
              </label>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">{t('aibo.team_form_new', 'New chat')}</p>
          )}
          {member.chatModel && <ModelNotice model={member.chatModel} fresh={choice.fresh} />}
          <Textarea
            rows={2}
            aria-label={instruction}
            placeholder={instruction}
            value={choice.task}
            onChange={(event) => onChange({ ...choice, task: event.target.value })}
          />
        </div>
      )}
    </div>
  )
}

export function RequestSummary({ choice, state }: { choice: Choice; state?: Delivery }) {
  const t = useTranslate()
  const { member, task, fresh } = choice
  return (
    <section className="space-y-2 border-t py-3">
      <Identity member={member} />
      <p className="break-words text-xs text-muted-foreground">
        {fresh || !member.resume
          ? t('aibo.team_form_new', 'New chat')
          : t('aibo.team_form_resume', 'Continue · {{title}}', { title: member.resume })}
      </p>
      {member.chatModel && <ModelNotice model={member.chatModel} fresh={fresh} />}
      {state ? (
        <DeliveryStatus state={state} />
      ) : (
        <dl className="select-text space-y-1 text-sm">
          <dt className="text-xs text-muted-foreground">
            {t('aibo.team_form_role', 'Role instructions')}
          </dt>
          <dd className="whitespace-pre-wrap break-words">
            {member.instructions.trim() || t('aibo.team_form_no_role', 'No role instructions')}
          </dd>
          {task.trim() && (
            <>
              <dt className="text-xs text-muted-foreground">
                {t('aibo.team_form_task', 'Additional instructions')}
              </dt>
              <dd className="whitespace-pre-wrap break-words">{task.trim()}</dd>
            </>
          )}
        </dl>
      )}
    </section>
  )
}
