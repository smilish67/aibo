import { useEffect, useState, useCallback, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { fingerprintString } from '../../../../../shared/text/string-fingerprint'
import { type Area, useAreas } from '../area-store'
import { useCatalog, type WorkspaceLink } from '../area-catalog'
import type { Channel, Thread } from '../records/model'
import { stamp } from '../records/citation'
import type { Colleague } from '../colleagues/model'
import { channelOrigin, type Dispatch } from './delegation'
import { useSessionAgents, type SessionAgents } from './session-actions'
import { teamWorkspace, teamResume } from './team-routing'
import {
  dispatchTeam,
  type TeamPick,
  type TeamProgress,
  useTeamProgress,
  type Recipient
} from './team-delivery'

type Report = (key: string, agents: SessionAgents) => void
function WorkspaceAgents({ workspace, report }: { workspace: WorkspaceLink; report: Report }) {
  const agents = useSessionAgents(workspace.id, true)
  useEffect(() => {
    report(workspace.key, agents)
  }, [workspace.key, agents, report])
  useEffect(() => () => report(workspace.key, null), [workspace.key, report])
  return null
}

export function useTeamAssignment(area: Area, channel: Channel, thread: Thread) {
  const t = useTranslate()
  const areas = useAreas((s) => s.areas)
  const profile = useAreas((s) => s.profileId)
  const { links } = useCatalog()
  const [observed, setObserved] = useState<Record<string, SessionAgents>>({})
  const report = useCallback<Report>((key, next) => {
    setObserved((current) => {
      const before = current[key]
      if (before?.host === next?.host && before?.chats.join() === next?.chats.join()) {
        return current
      }
      return { ...current, [key]: next }
    })
  }, [])
  const scope = JSON.stringify([profile, channel.id, thread.id])
  const progress = useTeamProgress((s) => s[scope])
  const [finished, setFinished] = useState<TeamProgress>({})
  const origin = channelOrigin(channel, thread)
  const batch = useRef<{ source: string; id: string } | null>(null)
  const workspaces = new Map<string, WorkspaceLink>()
  const recipients = new Map<string, Recipient>()
  const visible = areas.filter((a) => !a.archived && a.people.length > 0)
  const ordered = visible.toSorted((a, b) => Number(b.id === area.id) - Number(a.id === area.id))
  // Keep the picker current if a background workspace disconnects or its chat closes.
  const routes = useAppStore(
    useShallow((state) => ordered.map((target) => teamWorkspace(state, target, links)))
  )
  const resumable = useAppStore(
    useShallow((state) => {
      const rows = new Map<Colleague, Dispatch>()
      ordered.forEach((target, index) => {
        const workspace = routes[index]
        if (!workspace) {
          return
        }
        for (const person of target.people) {
          const resume = teamResume(state, workspace, target, areas, person, origin)
          if (resume) {
            rows.set(person, resume.row)
          }
        }
      })
      return rows
    })
  )
  const members = ordered.flatMap((target, index) => {
    const workspace = routes[index]
    if (workspace) {
      workspaces.set(workspace.key, workspace)
    }
    const agents = (workspace && observed[workspace.key]) || null
    return target.people.map((person) => {
      const key = fingerprintString(
        JSON.stringify([
          profile,
          target.id,
          target.instance,
          target.binding,
          workspace?.instance,
          person.id,
          person.name,
          person.agent,
          person.chatModel,
          person.instructions
        ])
      )
      const resume = resumable.get(person)
      const reason = !workspace
        ? t('aibo.team_route_unlinked', 'Check the connected workspace and host.')
        : !agents
          ? t('aibo.checking_agents_cd0530', 'Checking agents…')
          : agents.host !== workspace.host || !agents.chats.includes(person.agent)
            ? t('aibo.assign_no_brain', 'This brain is currently unavailable.')
            : undefined
      const resumeToken = resume?.token
      recipients.set(key, {
        area: target,
        person,
        agents,
        resumeToken,
        workspaceKey: workspace?.key,
        workspaceInstance: workspace?.instance
      })
      return {
        key,
        area: target.title,
        workspace: workspace?.title,
        project: target.project,
        name: person.name,
        brain: structuredAgentLabel(person.agent),
        chatModel: person.chatModel,
        instructions: person.instructions,
        available: !reason,
        reason,
        resumeToken,
        resume:
          resume &&
          t('aibo.team_route_last', '{{name}} · {{time}}', {
            name: person.name,
            time: stamp(resume.at)
          })
      }
    })
  })
  const probes = Array.from(workspaces.values(), (workspace) => (
    <WorkspaceAgents key={workspace.key} workspace={workspace} report={report} />
  ))
  const send = async (items: TeamPick[]) => {
    const eligible = items.filter(
      (item) => !finished[item.key] || finished[item.key]?.status === 'failed'
    )
    const source = JSON.stringify([scope, origin.sourceRevision])
    if (batch.current?.source !== source) {
      batch.current = { source, id: createNonSecureContextUuid() }
    }
    await dispatchTeam(
      scope,
      batch.current.id,
      { profile, origin, thread, recipients },
      eligible,
      (results) => setFinished((prev) => ({ ...prev, ...results }))
    )
  }
  return { members, send, busy: Boolean(progress), states: { ...finished, ...progress }, probes }
}
