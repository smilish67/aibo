import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type { Area } from '../area-store'
import { ModelNotice } from '../colleagues/ModelNotice'
import type { Colleague } from '../colleagues/model'
import type { Channel, Thread } from '../records/model'
import { newId } from '../records/model'
import { suggestedPerson, recipientPrompt, channelOrigin } from './delegation'
import { deliverRequest } from './deliver'
import { useSessionAgents } from './session-actions'
import { SessionProblem } from './session-html'

export type AssignProps = {
  channel: Channel
  text: string
  onPick: (text: string) => void
  post: (thread: Thread) => void
}

type Props = AssignProps & { area: Area; worktreeId: string }
function SubmitAssignment({
  person,
  area,
  worktreeId,
  text,
  channel,
  post
}: Props & { person: Colleague }) {
  const t = useTranslate()
  const agents = useSessionAgents(worktreeId, true)
  const [sending, setSending] = useState(false)
  const running = useRef(false)
  const ready = agents?.chats.includes(person.agent)
  const brain = structuredAgentLabel(person.agent)
  const submit = async () => {
    if (!ready || running.current || !text.trim()) {
      return
    }
    running.current = true
    setSending(true)
    try {
      const thread: Thread = { id: newId(), text, at: Date.now(), replies: [] }
      post(thread)
      await deliverRequest(
        area,
        worktreeId,
        { agent: person.agent },
        recipientPrompt(text, person),
        agents,
        person,
        channelOrigin(channel, thread)
      )
      toast.success(
        t('aibo.assign_started', '{{name}} started a new chat. Open it from the original post.', {
          name: person.name
        })
      )
    } catch (e) {
      toast.error(
        e instanceof SessionProblem
          ? e.message
          : t('aibo.assign_post_error', 'Post saved. Check the session before trying again.')
      )
    }
    running.current = false
    setSending(false)
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">
        {ready
          ? t(
              'aibo.assign_inline_hint',
              'New {{brain}} chat with this post and role instructions',
              { brain }
            )
          : agents
            ? t('aibo.assign_no_brain', 'This brain is currently unavailable.')
            : t('aibo.checking_agents_cd0530', 'Checking agents…')}
      </span>
      {ready && person.chatModel && <ModelNotice fresh model={person.chatModel} />}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={sending || !ready}
        onClick={() => void submit()}
      >
        {t('aibo.assign_inline', 'Post and assign to {{name}}', { name: person.name })}
      </Button>
    </div>
  )
}

export function ChannelAssignment(props: Props) {
  const { text, area, onPick } = props
  const person = suggestedPerson(area.people, text)
  if (person && text.length > person.name.length + 1) {
    return <SubmitAssignment {...props} person={person} />
  }
  const filter = text.slice(1).toLowerCase()
  return (
    <div className="flex min-w-0 flex-wrap gap-1">
      {area.people
        .filter((p) => p.name.toLowerCase().startsWith(filter))
        .slice(0, 6)
        .map((p) => (
          <Button
            size="xs"
            variant="ghost"
            type="button"
            key={p.id}
            onClick={() => onPick(`@${p.name} `)}
          >
            @{p.name} · {structuredAgentLabel(p.agent)}
          </Button>
        ))}
    </div>
  )
}
