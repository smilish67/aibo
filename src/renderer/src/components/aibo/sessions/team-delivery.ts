import { create } from 'zustand'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { type Area, useAreas } from '../area-store'
import type { Colleague } from '../colleagues/model'
import type { Thread } from '../records/model'
import { samePerson, recipientPrompt, type RequestOrigin } from './delegation'
import { deliverRequest } from './deliver'
import { DeliveryUncertain, type SessionAgents } from './session-actions'
import { SessionProblem } from './session-html'
import { teamResume, teamWorkspace } from './team-routing'

export type TeamPick = { key: string; task: string; fresh: boolean }
export type DeliveryState = { status: 'sending' | 'sent' | 'failed' | 'uncertain'; reason?: string }
export type TeamProgress = Record<string, DeliveryState>
export type Recipient = {
  area: Area
  person: Colleague
  agents: SessionAgents
  resumeToken?: string
  workspaceKey?: string
  workspaceInstance?: string
}
type Envelope = {
  profile?: string
  origin: RequestOrigin
  thread: Thread
  recipients: Map<string, Recipient>
}
export const useTeamProgress = create<Record<string, TeamProgress>>(() => ({}))

function targetChanged() {
  return new SessionProblem(
    translate(
      'aibo.team_route_changed',
      'The recipient or workspace changed. Review the request again.'
    )
  )
}

async function deliverMember(envelope: Envelope, pick: TeamPick, groupId: string) {
  const { recipients, origin, thread, profile } = envelope
  const recipient = recipients.get(pick.key)
  const data = useAreas.getState()
  if (!recipient || !profile || data.profileId !== profile || !data.ready) {
    throw targetChanged()
  }
  const { area, person, agents, resumeToken } = recipient
  const current = data.areas.find((a) => a.id === area.id)
  const store = useAppStore.getState()
  const workspace = current && teamWorkspace(store, current)
  if (
    !workspace ||
    !current ||
    recipient.workspaceKey !== workspace.key ||
    recipient.workspaceInstance !== workspace.instance ||
    current.binding !== area.binding ||
    current.instance !== area.instance ||
    current.project !== area.project ||
    current.title !== area.title ||
    current.people.filter((p) => p.id === person.id).length !== 1 ||
    !samePerson(
      current.people.find((p) => p.id === person.id),
      person
    ) ||
    agents?.host !== workspace.host ||
    !agents.chats.includes(person.agent)
  ) {
    throw targetChanged()
  }
  const resume = !pick.fresh && teamResume(store, workspace, current, data.areas, person, origin)
  if (!pick.fresh && (!resume || resume.row.token !== resumeToken)) {
    throw targetChanged()
  }
  const text = [
    pick.task.trim(),
    thread.text,
    thread.file && `첨부 파일 이름 · ${thread.file.title}`
  ]
    .filter(Boolean)
    .join('\n\n')
  const prompt = recipientPrompt(text, person)
  await deliverRequest(
    current,
    workspace.id,
    resume ? { tab: resume.tab } : { agent: person.agent },
    prompt,
    agents,
    person,
    origin,
    groupId
  )
}

export async function dispatchTeam(
  scope: string,
  groupId: string,
  envelope: Envelope,
  requests: TeamPick[],
  notify: (next: TeamProgress) => void
) {
  if (!requests.length || useTeamProgress.getState()[scope]) {
    return
  }
  const items = Array.from(new Map(requests.map((r) => [r.key, r])).values())
  let states: TeamProgress = Object.fromEntries(items.map((r) => [r.key, { status: 'sending' }]))
  function publish() {
    useTeamProgress.setState({ [scope]: states })
    notify(states)
  }
  publish()
  try {
    await Promise.all(
      items.map(async (item) => {
        let next: DeliveryState
        try {
          await deliverMember(envelope, item, groupId)
          next = { status: 'sent' }
        } catch (error) {
          const confirmedFailure =
            error instanceof SessionProblem && !(error instanceof DeliveryUncertain)
          next = {
            status: confirmedFailure ? 'failed' : 'uncertain',
            reason:
              error instanceof SessionProblem
                ? error.message
                : translate(
                    'aibo.team_route_uncertain',
                    'Check the original chat before retrying. Delivery could not be confirmed.'
                  )
          }
        }
        states = { ...states, [item.key]: next }
        publish()
      })
    )
  } finally {
    useTeamProgress.setState((state) => {
      const next = { ...state }
      delete next[scope]
      return next
    }, true)
  }
}
