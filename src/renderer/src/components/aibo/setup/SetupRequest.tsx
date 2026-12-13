import { useId, useRef, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { SecuritySurface } from '@/components/ui/security-surface'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type { SetupEnvironment } from '../../../../../shared/aibo/setup-environment'
import type { Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { deliverRequest } from '../sessions/deliver'
import { DeliveryUncertain, type SessionAgents } from '../sessions/session-actions'
import { trackSetupRequest } from './first-request'
import { deviceSummary } from './proposal'

type Props = {
  scope: string
  worktreeId: string
  agent?: Colleague['agent']
  data?: SetupEnvironment
  agents: SessionAgents
  resolve: () => Area | undefined
  onPending: (value: boolean) => void
}

export function SetupRequest({
  scope,
  worktreeId,
  agent,
  data,
  agents,
  resolve,
  onPending
}: Props) {
  const t = useTranslate()
  const id = useId()
  const busy = useRef(false)
  const [sending, setSending] = useState(false)
  const [task, setTask] = useState('')
  const [include, setInclude] = useState<SetupEnvironment>()
  const [issue, setIssue] = useState('')
  const [confirm, setConfirm] = useState<{
    agent: Colleague['agent']
    text: string
    scope: string
  }>()
  const instruction = t(
    'aibo.setup_prompt',
    'Design one Aibo colleague for the request above. Suggest a name, role instructions and a short setup plan for the character, model and voice. Use only the supplied information. Do not use tools, access files, run commands or install anything. Reply in the language of the request with exactly one JSON object using three string fields: name (up to 80 characters), instructions (up to 4000 characters), plan (up to 2400 characters).'
  )
  const summary = data && data === include ? deviceSummary(data) : ''
  const message = [t('aibo.setup_request', 'Setup request'), task.trim(), instruction, summary]
    .filter(Boolean)
    .join('\n\n')
  const canSend = agent && agents?.chats.includes(agent) && task.trim() && message.length <= 3000
  const reviewed =
    canSend && confirm?.agent === agent && confirm.text === message && confirm.scope === scope

  async function submit() {
    if (!agent || !canSend || busy.current) {
      return
    }
    setIssue('')
    if (!reviewed) {
      setConfirm({ agent, text: message, scope })
      return
    }
    const area = resolve()
    if (!area) {
      return
    }
    busy.current = true
    setSending(true)
    onPending(true)
    const request = trackSetupRequest(area, worktreeId, agent)
    try {
      await deliverRequest(area, worktreeId, { agent, setup: true }, message, agents)
      request.delivered(task)
      setTask('')
      setInclude(undefined)
    } catch (err) {
      request.clear()
      setIssue(
        err instanceof DeliveryUncertain
          ? t(
              'aibo.setup_unsure',
              'Delivery is uncertain. Check the original chat before sending again.'
            )
          : t(
              'aibo.setup_send_failed',
              'Could not send this request. Check your workspace and agent settings.'
            )
      )
    }
    setConfirm(undefined)
    busy.current = false
    setSending(false)
    onPending(false)
  }

  return (
    <SecuritySurface>
      <section className="space-y-3 py-4 border-t">
        <div className="space-y-1">
          <Label htmlFor={id}>
            {t('aibo.setup_ask', 'What kind of work do you need a colleague for?')}
          </Label>
          <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'aibo.setup_ask_hint',
              'Ask for a name and role first. You can assign the work after adding the colleague.'
            )}
          </p>
        </div>
        <Textarea
          id={id}
          aria-describedby={`${id}-hint`}
          className="resize-y min-h-20"
          maxLength={2200}
          rows={3}
          value={task}
          placeholder={t(
            'aibo.setup_example',
            'Review the subtitles, point out changes in meaning and ask before saving a new rule.'
          )}
          onChange={(event) => {
            setTask(event.currentTarget.value)
            setConfirm(undefined)
          }}
        />
        {data && (
          <div className="flex gap-2 items-center">
            <Checkbox
              id={`${id}-device`}
              checked={data === include}
              onCheckedChange={(checked) => {
                setInclude(checked === true ? data : undefined)
                setConfirm(undefined)
              }}
            />
            <Label variant="control" htmlFor={`${id}-device`}>
              {t('aibo.setup_attach', 'Include a summary of this computer in the request')}
            </Label>
          </div>
        )}
        {reviewed && (
          <div className="space-y-2">
            <p className="text-xs font-medium">
              {t('aibo.setup_review', 'Full message to {{agent}}', {
                agent: structuredAgentLabel(agent)
              })}
            </p>
            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed rounded-md bg-muted p-3 overflow-y-auto max-h-64 scrollbar-sleek">
              {message}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.setup_consent',
                'This starts a new chat. Aibo imports the profile as a draft for you to review.'
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.setup_privacy',
                'Reviewed requests can remain in chat history. Check the agent permissions and external provider settings.'
              )}
            </p>
          </div>
        )}
        {message.length > 3000 && (
          <p role="alert" className="text-xs text-destructive">
            {t('aibo.setup_long', 'Shorten your request or remove the device summary.')}
          </p>
        )}
        {issue && (
          <p role="alert" className="text-xs text-destructive">
            {issue}
          </p>
        )}
        <div className="flex flex-wrap gap-2 items-center">
          <Button
            type="button"
            size="sm"
            disabled={!canSend || sending}
            onClick={() => void submit()}
          >
            {sending
              ? t('aibo.setup_sending', 'Sending…')
              : reviewed
                ? t('aibo.setup_submit', 'Send to {{agent}}', {
                    agent: structuredAgentLabel(agent)
                  })
                : t('aibo.setup_preview', 'Review setup request')}
            {reviewed && <ArrowUpRight />}
          </Button>
          {reviewed && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(undefined)}>
              {t('aibo.setup_back', 'Back')}
            </Button>
          )}
        </div>
      </section>
    </SecuritySurface>
  )
}
