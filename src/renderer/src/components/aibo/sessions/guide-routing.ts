import type { AppState } from '@/store/types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { redactSecretLike } from '../../../../../shared/crash-reporting/crash-report-redaction'
import type { Area } from '../area-store'
import type { WorkspaceLink } from '../area-catalog'
import type { Colleague } from '../colleagues/model'
import { matchesDispatch, samePerson } from './delegation'
import { teamChatTab, teamWorkspace } from './team-routing'

export function directSummary(text: string): string {
  return redactSecretLike(text).trim().replace(/\s+/gu, ' ').slice(0, 100).trimEnd().toWellFormed()
}

export function guideWorkspaceMatches(current: WorkspaceLink | undefined, expected: WorkspaceLink) {
  return (
    current?.key === expected.key &&
    current.id === expected.id &&
    current.host === expected.host &&
    current.instance === expected.instance &&
    current.projectId === expected.projectId &&
    current.project === expected.project &&
    current.title === expected.title
  )
}

export function guideMember(area: Area, person: Colleague): boolean {
  const matches = area.people.filter((p) => p.id === person.id)
  return matches.length === 1 && samePerson(matches[0], person)
}

export function guideChat(
  state: AppState,
  area: Area,
  areas: Area[],
  person: Colleague,
  preferredToken?: string
) {
  // Pick the latest assignment first. Filtering by compatibility first could revive an old chat.
  const row = area.dispatches.find((d) =>
    preferredToken === undefined ? d.personId === person.id : d.token === preferredToken
  )
  if (
    !row?.directLabel ||
    row.origin ||
    row.groupId ||
    row.personId !== person.id ||
    !guideMember(area, person) ||
    row.sender !== person.name ||
    row.agent !== person.agent ||
    areas.filter((a) => a.id === area.id).length !== 1 ||
    !areas.includes(area) ||
    areas.flatMap((a) => a.dispatches).filter((r) => r.token === row.token).length !== 1 ||
    area.dispatches.find(
      (r) => r.tabId === row.tabId || (r.sessionId === row.sessionId && r.host === row.host)
    ) !== row ||
    area.dispatches.some(
      (r) =>
        r.sessionId === row.sessionId &&
        r.host === row.host &&
        (!r.directLabel || r.origin || r.groupId || r.personId !== row.personId)
    )
  ) {
    return
  }
  const workspace = teamWorkspace(state, area)
  if (!workspace) {
    return
  }
  const tab = teamChatTab(state, workspace, area, areas, row.tabId)
  return matchesDispatch(row, tab) ? { row, tab, workspace } : undefined
}

export function directTabToken(
  state: AppState,
  area: Area,
  areas: Area[],
  person: Colleague | undefined,
  tab: Tab
) {
  const candidate = area.dispatches.find((r) => r.tabId === tab.id)
  if (candidate && person && matchesDispatch(candidate, tab)) {
    return guideChat(state, area, areas, person, candidate.token)?.row.token
  }
  return undefined
}
