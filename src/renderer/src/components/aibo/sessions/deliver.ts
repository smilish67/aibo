import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useAppStore } from '@/store'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { Area } from '../area-store'
import { matchesArea, useAreas, updateArea } from '../area-store'
import { matchWorkspace, workspaceCatalog } from '../area-catalog'
import type { Colleague } from '../colleagues/model'
import { currentSessionTab } from './area-session-tabs'
import { knowledgeText, selectedKnowledgeValid } from '../knowledge/model'
import { availableNotes } from '../knowledge/standards'
import type { PromptDestination } from './SessionPrompt'
import { DeliveryUncertain, startChat, sendToChat, type SessionAgents } from './session-actions'
import { samePerson, currentOrigin, type RequestOrigin, type Dispatch } from './delegation'
import { SessionProblem } from './session-html'
import { promptBufferEntry } from './draft-buffer'
import { teamWorkspace } from './team-routing'
import { directSummary, directTabToken } from './guide-routing'
import { confirmRequest } from './confirm-request'

function currentArea(area: Area, profileId?: string) {
  const store = useAreas.getState()
  const app = useAppStore.getState()
  if (
    !profileId ||
    store.profileId !== profileId ||
    app.activeOrcaProfileId !== profileId ||
    app.orcaProfileSwitching ||
    !store.ready ||
    store.conflict ||
    store.error
  ) {
    return
  }
  const matches = store.areas.filter((a) => a.id === area.id)
  const [current] = matches
  return matches.length === 1 &&
    !current.archived &&
    current.projectId === area.projectId &&
    current.binding === area.binding &&
    current.instance === area.instance
    ? current
    : undefined
}

type RequestArgs = [
  area: Area,
  worktreeId: string,
  destination:
    | (PromptDestination & { knowledgeKeys?: string[] })
    | { agent: Colleague['agent']; setup: true },
  prompt: string,
  agents: SessionAgents,
  person?: Colleague,
  quick?: RequestOrigin,
  groupId?: string
]
export function deliverRequest(...args: RequestArgs): Promise<void>
export function deliverRequest(...args: [...RequestArgs, directLabel: string]): Promise<Dispatch>
export async function deliverRequest(
  ...args: [...RequestArgs, directLabel?: string]
): Promise<void | Dispatch> {
  const [area, worktreeId, destination, prompt, agents, person, quick, groupId, label] = args
  const directLabel = label === undefined ? undefined : directSummary(label)
  if (label !== undefined && (!directLabel || !person || quick || groupId !== undefined)) {
    throw new SessionProblem('받는 동료와 요청 내용을 다시 확인하세요.')
  }
  const { profileId } = useAreas.getState()
  if (currentArea(area, profileId) !== area) {
    throw new SessionProblem('영역이 변경되었습니다. 받는 동료와 자료를 다시 확인하세요.')
  }
  const token = createNonSecureContextUuid()
  const changedChat = () =>
    new DeliveryUncertain(
      '이미 요청을 보냈습니다. 세션 연결이 바뀌어 기록할 수 없습니다. 원래 채팅을 확인하세요.'
    )
  const setup = 'setup' in destination && destination.setup
  if (
    setup &&
    (label || person || quick || groupId || !agents?.chats.includes(destination.agent))
  ) {
    throw new SessionProblem('설정 요청에 사용할 브레인을 다시 확인하세요.')
  }
  const keys = 'knowledgeKeys' in destination ? destination.knowledgeKeys?.slice() : undefined
  const referencesValid = (target: Area) => {
    if (!keys?.length) {
      return true
    }
    const notes = availableNotes(target.records.notes, useAreas.getState().channels)
    return (
      selectedKnowledgeValid(notes, keys) && prompt.endsWith(`\n\n${knowledgeText(notes, keys)}`)
    )
  }
  if (!referencesValid(area)) {
    throw new SessionProblem('아르카디아 기록이나 근거가 바뀌었습니다. 다시 선택하세요.')
  }
  const fromDraft = !directLabel && !quick && !setup
  const submitted = fromDraft ? promptBufferEntry(area) : undefined
  const sameDraft = (current: Area) =>
    !!submitted &&
    promptBufferEntry(current) === submitted &&
    current.draftKey === area.draftKey &&
    current.draft === area.draft
  const origin = fromDraft ? area.draftOrigin : quick
  const teamArea = groupId || directLabel || setup ? area : undefined
  if (groupId && (!person || quick?.kind !== 'channels')) {
    throw new SessionProblem('대상 동료와 채널 원문을 다시 확인하세요.')
  }
  if (!currentOrigin(area, useAreas.getState().channels, origin)) {
    throw new SessionProblem('원문이나 담당자가 바뀌었습니다. 원문에서 다시 요청해 주세요.')
  }
  if (origin && /\[\[aibo:/iu.test(prompt)) {
    throw new SessionProblem('요청에 이전 작업 식별자가 있습니다. 식별자를 지우고 다시 시도하세요.')
  }
  let clientMessageId: string | undefined
  let opened: string | undefined
  let sessionId: string | undefined
  let prior: string | undefined
  if ('tab' in destination) {
    if (directLabel) {
      prior = directTabToken(
        useAppStore.getState(),
        area,
        useAreas.getState().areas,
        person,
        destination.tab
      )
      if (!prior) {
        throw new SessionProblem('연결된 채팅을 다시 확인하세요.')
      }
    }
    const tab = teamArea ? destination.tab : currentSessionTab(worktreeId, destination.tab.id)
    if (
      destination.tab.worktreeId !== worktreeId ||
      !area.linkedIds.includes(destination.tab.id) ||
      tab?.createdAt !== destination.tab.createdAt
    ) {
      throw new SessionProblem('연결된 채팅을 다시 확인하세요.')
    }
    clientMessageId = await sendToChat(destination.tab, prompt, teamArea)
    opened = destination.tab.id
  } else {
    const host = agents?.host
    const target = structuredAgentSessionTargetForHost(host)
    const environment = target?.kind === 'environment' ? target.environmentId : undefined
    const pairing = environment ? getRuntimeEnvironmentRevision(environment) : undefined
    const workspace = () => {
      const state = useAppStore.getState()
      if (
        !target ||
        !host ||
        getResolvedExecutionHostIdForWorktree(state, worktreeId) !== host ||
        (environment &&
          (pairing === undefined || getRuntimeEnvironmentRevision(environment) !== pairing))
      ) {
        return
      }
      const link = teamArea
        ? teamWorkspace(state, teamArea)
        : matchWorkspace(workspaceCatalog(state), worktreeId, host)
      return link && link.id === worktreeId && link.host === host && matchesArea(area, link)
        ? link
        : undefined
    }
    const initial = workspace()
    const canSend = () => {
      const current = currentArea(area, profileId)
      const link = workspace()
      if (
        !initial ||
        !current ||
        !link ||
        link.instance !== initial.instance ||
        current.title !== area.title ||
        current.project !== area.project ||
        (fromDraft && !sameDraft(current)) ||
        !referencesValid(current) ||
        !currentOrigin(current, useAreas.getState().channels, origin)
      ) {
        return false
      }
      if (!person) {
        return true
      }
      const members = current.people.filter((p) => p.id === person.id)
      return (
        members.length === 1 && samePerson(members[0], person) && destination.agent === person.agent
      )
    }
    if (!canSend()) {
      throw new SessionProblem('영역이 변경되었습니다. 받는 동료와 자료를 다시 확인하세요.')
    }
    clientMessageId = await startChat(
      {
        worktreeId,
        agent: destination.agent,
        ...(person?.chatModel && { chatModel: person.chatModel }),
        teamArea,
        host,
        canSend,
        onOpened: (id, settledId) => {
          opened = id
          sessionId = settledId
        }
      },
      prompt
    )
    const finalWorkspace = workspace()
    if (!finalWorkspace || finalWorkspace.instance !== initial?.instance) {
      throw changedChat()
    }
  }
  const acceptance =
    person && (directLabel || person.character?.playOnRequest)
      ? await confirmRequest({
          area,
          profileId,
          worktreeId,
          tabId: opened,
          clientMessageId,
          agent: person.agent,
          sessionId: 'tab' in destination ? destination.tab.entityId : sessionId,
          createdAt: 'tab' in destination ? destination.tab.createdAt : undefined
        })
      : undefined
  const current = currentArea(area, profileId)
  const tabs = useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []
  const tab = tabs.find((t) => t.id === opened)
  if (
    !current ||
    !tab ||
    tab.contentType !== 'agent-session' ||
    !tab.agentSessionAgent ||
    tab.worktreeId !== worktreeId ||
    (directLabel &&
      !prior &&
      current.dispatches.some((d) => d.tabId === tab.id || d.sessionId === tab.entityId)) ||
    (directLabel &&
      prior &&
      directTabToken(useAppStore.getState(), current, useAreas.getState().areas, person, tab) !==
        prior) ||
    tabs.filter((t) => t.id === opened).length !== 1 ||
    ('tab' in destination
      ? !current.linkedIds.includes(tab.id) ||
        destination.tab.entityId !== tab.entityId ||
        destination.tab.createdAt !== tab.createdAt ||
        destination.tab.executionHostId !== tab.executionHostId ||
        destination.tab.agentSessionAgent !== tab.agentSessionAgent
      : !sessionId ||
        sessionId !== tab.entityId ||
        tabs.filter((t) => t.contentType === 'agent-session' && t.entityId === sessionId).length !==
          1 ||
        useAreas.getState().areas.some((a) => a.id !== area.id && a.linkedIds.includes(tab.id)) ||
        destination.agent !== tab.agentSessionAgent ||
        (tab.executionHostId ?? 'local') !== agents?.host)
  ) {
    throw changedChat()
  }
  const record: Dispatch = {
    token,
    ...(directLabel ? { directLabel } : {}),
    ...(setup ? { setup: true } : {}),
    ...(keys?.length ? { knowledgeKeys: keys } : {}),
    groupId,
    clientMessageId: clientMessageId || null,
    ...(acceptance && { acceptance }),
    origin,
    at: Date.now(),
    agent: tab.agentSessionAgent,
    ...(!('tab' in destination) && person?.chatModel && { requestedModel: person.chatModel }),
    tabId: tab.id,
    sessionId: tab.entityId,
    worktreeId,
    host: tab.executionHostId,
    createdAt: tab.createdAt,
    personId:
      person &&
      samePerson(
        current.people.find((p) => p.id === person.id),
        person
      )
        ? person.id
        : undefined,
    sender: person?.name ?? structuredAgentLabel(tab.agentSessionAgent)
  }
  updateArea(current.id, {
    ...(!current.linkedIds.includes(tab.id) ? { linkedIds: [tab.id, ...current.linkedIds] } : {}),
    dispatches: [record, ...current.dispatches].slice(0, 60),
    ...(fromDraft && sameDraft(current)
      ? { draft: undefined, draftKey: undefined, draftOrigin: undefined }
      : {})
  })
  return directLabel ? record : undefined
}
