import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { maxDraftLength } from '../../../../../shared/aibo/companion'
import { useAreas, type Area } from '../area-store'
import type { WorkspaceLink } from '../area-catalog'
import type { Colleague } from '../colleagues/model'
import { knowledgeText, selectedKnowledgeValid } from '../knowledge/model'
import { availableNotes } from '../knowledge/standards'
import { recipientPrompt, type Dispatch } from './delegation'
import { deliverRequest } from './deliver'
import { guideChat, guideMember, guideWorkspaceMatches } from './guide-routing'
import type { SessionAgents } from './session-actions'
import { SessionProblem } from './session-html'
import { teamWorkspace } from './team-routing'

export function guideResume(
  state: AppState,
  workspace: WorkspaceLink,
  area: Area,
  areas: Area[],
  person: Colleague,
  preferredToken?: string
): Dispatch | undefined {
  const chat = guideChat(state, area, areas, person, preferredToken)
  return chat && guideWorkspaceMatches(chat.workspace, workspace) ? chat.row : undefined
}

const pending = new Set<string>()

export async function sendGuideRequest(args: {
  profileId: string
  area: Area
  workspace: WorkspaceLink
  person: Colleague
  agents: SessionAgents
  text: string
  resumeToken?: string
  knowledgeKeys?: string[]
}): Promise<Dispatch> {
  const { profileId, area, workspace, person, agents, resumeToken } = args
  const text = args.text.trim()
  const key = JSON.stringify([profileId, area.id, person.id])
  if (pending.has(key)) {
    throw new SessionProblem('이 동료에게 요청을 보내고 있습니다.')
  }
  const data = useAreas.getState()
  const state = useAppStore.getState()
  const current = data.areas.find((item) => item.id === area.id)
  if (
    !profileId ||
    data.profileId !== profileId ||
    !current ||
    area.archived ||
    current.projectId !== area.projectId ||
    current.binding !== area.binding ||
    current.instance !== area.instance ||
    current.project !== area.project ||
    current.title !== area.title ||
    !guideMember(area, person) ||
    !guideMember(current, person) ||
    !guideWorkspaceMatches(teamWorkspace(state, current), workspace) ||
    agents?.host !== workspace.host ||
    !agents.chats.includes(person.agent)
  ) {
    throw new SessionProblem('영역이 변경되었습니다. 받는 동료와 자료를 다시 확인하세요.')
  }
  const keys = args.knowledgeKeys ?? []
  const notes = keys.length ? availableNotes(current.records.notes, data.channels) : []
  if (!selectedKnowledgeValid(notes, keys) || !selectedKnowledgeValid(area.records.notes, keys)) {
    throw new SessionProblem('아르카디아 기록이나 근거가 바뀌었습니다. 다시 선택하세요.')
  }
  const prompt = recipientPrompt(text, person, knowledgeText(notes, keys))
  if (!text || prompt.length > maxDraftLength) {
    throw new SessionProblem(
      '요청 내용을 입력하고 동료 역할과 첨부 기록을 포함해 3,000자 이내로 작성하세요.'
    )
  }
  const resume =
    resumeToken === undefined
      ? undefined
      : guideChat(state, current, data.areas, person, resumeToken)
  if (
    resumeToken !== undefined &&
    (!resume ||
      !guideWorkspaceMatches(resume.workspace, workspace) ||
      !area.dispatches.some(
        (row) =>
          row.token === resumeToken &&
          row.tabId === resume.row.tabId &&
          row.sessionId === resume.row.sessionId &&
          row.createdAt === resume.row.createdAt &&
          row.host === resume.row.host &&
          row.agent === resume.row.agent &&
          row.personId === person.id &&
          row.directLabel === resume.row.directLabel &&
          !row.origin &&
          !row.groupId
      ))
  ) {
    throw new SessionProblem('연결된 채팅을 다시 확인하세요.')
  }
  pending.add(key)
  try {
    return await deliverRequest(
      current,
      workspace.id,
      resume
        ? { tab: resume.tab, knowledgeKeys: keys }
        : { agent: person.agent, knowledgeKeys: keys },
      prompt,
      agents,
      person,
      undefined,
      undefined,
      text
    )
  } finally {
    pending.delete(key)
  }
}
