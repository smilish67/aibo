import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useAppStore } from '@/store'
import { updateArea, useAreas, type Area } from '../area-store'
import { activeProfile } from '../characters/pinned-request'
import type { SessionAgents } from '../sessions/session-actions'
import { teamWorkspace } from '../sessions/team-routing'
import type { MissingBrain } from './model'
import { reconnectColleague } from './restore'

type Props = {
  area: Area
  agents: SessionAgents
  worktreeId: string
  onRestore?: (id: string) => void
}

function RestoreRow({
  area,
  agents,
  worktreeId,
  onRestore,
  missing
}: Props & { missing: MissingBrain }) {
  const t = useTranslate()
  const { person } = missing
  const [choice, choose] = useState<{ item: MissingBrain; host: string; agent: string }>()
  const selected =
    choice?.item === missing && choice.host === agents?.host
      ? agents?.chats.find((agent) => agent === choice.agent)
      : undefined
  const label = t('aibo.restore_pick', 'Choose a brain for {{name}}', { name: person.name })

  function restore() {
    const data = useAreas.getState()
    const app = useAppStore.getState()
    const workspace = teamWorkspace(app, area)
    const patch =
      selected &&
      agents?.host &&
      workspace?.id === worktreeId &&
      workspace.host === agents.host &&
      data.ready &&
      !data.error &&
      !data.conflict &&
      activeProfile(app, data.profileId) &&
      data.areas.includes(area) &&
      reconnectColleague(area, missing, selected, agents.chats)
    if (!patch) {
      toast.error(
        t(
          'aibo.people_conflict',
          'This profile changed while you were editing. Cancel and check the latest version.'
        )
      )
      return
    }
    updateArea(area.id, patch)
    onRestore?.(person.id)
  }

  return (
    <li className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
        <span className="font-medium">{person.name}</span>
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {t('aibo.restore_previous', 'Previous brain and model')}
          </summary>
          <bdi>{person.agent}</bdi>
          {person.chatModel && (
            <>
              {' '}
              · <bdi>{person.chatModel}</bdi>
            </>
          )}
        </details>
      </div>
      {agents?.host && agents.chats.length ? (
        <>
          <Select
            value={selected ?? ''}
            onValueChange={(agent) => {
              if (agents.host) {
                choose({ item: missing, host: agents.host, agent })
              }
            }}
          >
            <SelectTrigger size="sm" aria-label={label} className="min-w-0 max-w-full">
              <SelectValue placeholder={t('aibo.restore_select', 'Choose a brain')} />
            </SelectTrigger>
            <SecuritySurface>
              <SelectContent position="popper">
                {agents.chats.map((agent) => (
                  <SelectItem key={agent} value={agent}>
                    {structuredAgentLabel(agent)}
                  </SelectItem>
                ))}
              </SelectContent>
            </SecuritySurface>
          </Select>
          <Button type="button" size="sm" variant="outline" disabled={!selected} onClick={restore}>
            {t('aibo.restore_connect', 'Reconnect')}
          </Button>
        </>
      ) : (
        <span role="status" className="text-xs text-muted-foreground">
          {agents
            ? t(
                'aibo.people_missing',
                'No chat agents are available here. Check Agent settings under New session.'
              )
            : t('aibo.people_checking', 'Checking chat agents…')}
        </span>
      )}
    </li>
  )
}

export function RestoreColleagues(props: Props) {
  const t = useTranslate()
  const { missingBrains } = props.area
  if (!missingBrains?.length) {
    return null
  }
  return (
    <section className="space-y-2 border-b pb-3 text-sm">
      <h3 className="font-medium">
        {t('aibo.restore_heading', 'These colleagues need a new brain')}
      </h3>
      <p className="text-xs text-muted-foreground">
        {t(
          'aibo.restore_hint',
          'The previous brain is unavailable for the colleagues below. Other colleagues are unaffected. Their roles, files and chats stay in place. Nothing is sent now. Their next request starts a new chat with the default model.'
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          'aibo.restore_history',
          'In Sessions, look under Linked sessions for open chats and Past sessions for saved entries. You can reopen a chat when its original workspace and provider are available.'
        )}
      </p>
      <ul className="space-y-2">
        {missingBrains.map((item) => (
          <RestoreRow
            key={JSON.stringify([props.area.id, props.worktreeId, item.person.id, item.position])}
            {...props}
            missing={item}
          />
        ))}
      </ul>
    </section>
  )
}
