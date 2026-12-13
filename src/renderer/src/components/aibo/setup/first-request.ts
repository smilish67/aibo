import { create } from 'zustand'
import { useAppStore } from '@/store'
import { sameStructuredAgentSessionOwnerInputs } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { addressGuide } from '../guide/entry'
import { destinationKey } from '../guide/GuidePeople'
import { matchesDispatch, samePerson, type Dispatch } from '../sessions/delegation'
import { guideMember } from '../sessions/guide-routing'
import { latestInChat } from '../sessions/open-dispatch'
import { teamChatTab, teamWorkspace } from '../sessions/team-routing'

type Scope = Pick<Area, 'id' | 'binding' | 'instance' | 'projectId'>
type FirstRequest = {
  profileId: string
  scope: Scope
  row: Dispatch
  text: string
  person?: Colleague
  expires: number
}

// A single, short-lived offer in this renderer. Neither the area nor its receipt owns the text.
const useRequest = create<FirstRequest | null>(() => null)
const lifetime = 15 * 60_000
let forget: (() => void) | undefined

function matchesScope(area: Area, scope: Scope) {
  return (
    !area.archived &&
    area.id === scope.id &&
    area.binding === scope.binding &&
    area.instance === scope.instance &&
    area.projectId === scope.projectId
  )
}

function currentArea(profileId: string | undefined, scope: Scope) {
  const app = useAppStore.getState()
  const store = useAreas.getState()
  if (
    !profileId ||
    app.orcaProfileSwitching ||
    app.activeOrcaProfileId !== profileId ||
    store.profileId !== profileId ||
    !store.ready ||
    store.error ||
    store.conflict
  ) {
    return
  }
  const matches = store.areas.filter((area) => area.id === scope.id)
  const [area] = matches
  return matches.length === 1 && matchesScope(area, scope) ? area : undefined
}

export function setupSource(profileId: string | undefined, scope: Scope, row: Dispatch) {
  const area = currentArea(profileId, scope)
  const { areas } = useAreas.getState()
  if (
    !area ||
    !row.setup ||
    !row.clientMessageId ||
    row.personId ||
    row.origin ||
    row.groupId ||
    row.directLabel ||
    area.dispatches.find((d) => d.setup) !== row ||
    !latestInChat(area, row) ||
    areas.flatMap((a) => a.dispatches).filter((r) => r.token === row.token).length !== 1
  ) {
    return
  }
  const app = useAppStore.getState()
  const workspace = teamWorkspace(app, area)
  const tab = workspace && teamChatTab(app, workspace, area, areas, row.tabId)
  return matchesDispatch(row, tab) ? tab : undefined
}

function isNewMember(area: Area, person: Colleague) {
  // With no prior direct chat the regular guide defaults to a new conversation.
  return guideMember(area, person) && !area.dispatches.some((d) => d.personId === person.id)
}

export function trackSetupRequest(area: Area, worktreeId: string, agent: Colleague['agent']) {
  forget?.()
  const { profileId } = useAreas.getState()
  const { id, binding, instance, projectId } = area
  const scope = { id, binding, instance, projectId }
  const prior = new Set(area.dispatches.map((row) => row.token))
  const expires = Date.now() + lifetime
  let receipt: Dispatch | undefined

  function clear() {
    if (forget !== clear) {
      return
    }
    forget = undefined
    clearTimeout(timer)
    stopApp()
    stopAreas()
    useRequest.setState(null, true)
  }

  function recheck() {
    const current = currentArea(profileId, scope)
    if (!current || Date.now() >= expires) {
      clear()
      return
    }
    const person = useRequest.getState()?.person
    if (
      (receipt && !setupSource(profileId, scope, receipt)) ||
      (person && !isNewMember(current, person))
    ) {
      clear()
    }
  }

  const timer = setTimeout(clear, lifetime)
  const stopAreas = useAreas.subscribe((store, previous) => {
    if (!receipt && store.areas !== previous.areas) {
      // Setup delivery returns void. Only accept one newly prepended setup receipt.
      const current = store.areas.find((a) => a.id === id)
      const added = current?.dispatches.filter((d) => d.setup && !prior.has(d.token))
      if (added?.length) {
        const [row] = added
        if (
          added.length !== 1 ||
          current?.dispatches[0] !== row ||
          row.agent !== agent ||
          row.worktreeId !== worktreeId
        ) {
          clear()
          return
        }
        receipt = row
      }
    }
    recheck()
  })
  const stopApp = useAppStore.subscribe((app, previous) => {
    if (
      app.orcaProfileSwitching ||
      app.activeOrcaProfileId !== profileId ||
      app.unifiedTabsByWorktree[worktreeId] !== previous.unifiedTabsByWorktree[worktreeId] ||
      !sameStructuredAgentSessionOwnerInputs(app, previous)
    ) {
      recheck()
    }
  })
  forget = clear

  return {
    clear,
    delivered(text: string) {
      if (forget !== clear || useRequest.getState()) {
        return
      }
      if (
        !profileId ||
        !receipt ||
        !text.trim() ||
        Date.now() >= expires ||
        !setupSource(profileId, scope, receipt)
      ) {
        clear()
        return
      }
      useRequest.setState({ profileId, scope, row: receipt, text, expires }, true)
    }
  }
}

export function offerFirstRequest(before: Area, row: Dispatch, person: Colleague) {
  const request = useRequest.getState()
  if (!request || request.row !== row || request.person || !matchesScope(before, request.scope)) {
    return
  }
  const area = currentArea(request.profileId, request.scope)
  if (
    !area ||
    !before.dispatches.includes(row) ||
    before.people.some((p) => p.id === person.id) ||
    !area.people.includes(person) ||
    !isNewMember(area, person) ||
    Date.now() >= request.expires ||
    !setupSource(request.profileId, request.scope, row)
  ) {
    forget?.()
    return
  }
  useRequest.setState({ ...request, person }, true)
}

function offeredTo(
  request: FirstRequest,
  profileId: string | undefined,
  area: Area,
  person: Colleague
) {
  return (
    request.profileId === profileId &&
    matchesScope(area, request.scope) &&
    area.dispatches.includes(request.row) &&
    samePerson(request.person, person) &&
    isNewMember(area, person)
  )
}

export function useFirstRequest(profileId: string | undefined, area: Area, person: Colleague) {
  return useRequest((request) =>
    request && offeredTo(request, profileId, area, person) ? request.row.token : undefined
  )
}

export function dismissFirstRequest(token: string) {
  if (useRequest.getState()?.row.token === token) {
    forget?.()
  }
}

export function openFirstRequest(token: string, profileId: string, area: Area, person: Colleague) {
  const request = useRequest.getState()
  if (
    !request ||
    request.row.token !== token ||
    !offeredTo(request, profileId, area, person) ||
    currentArea(profileId, request.scope) !== area ||
    Date.now() >= request.expires ||
    !setupSource(profileId, area, request.row)
  ) {
    return 'changed'
  }
  if (!addressGuide(profileId, destinationKey(area, person), { setupTask: request.text })) {
    return 'full'
  }
  dismissFirstRequest(token)
  return 'opened'
}
