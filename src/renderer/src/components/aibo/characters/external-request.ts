import { getIntlLocale, translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { sameStructuredAgentSessionOwnerInputs } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { parseBrainAsk, type BrainAnswer } from '../../../../../shared/aibo/brain-ask'
import type { BrainEntry } from '../../../../../shared/aibo/brain-actions'
import { isBrainKey, isBrainRegistrationId } from '../../../../../shared/aibo/brain-registry'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { checkAreaWrites, updateArea, useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { guideMember, directSummary } from '../sessions/guide-routing'
import { recipientPrompt } from '../sessions/delegation'
import { teamWorkspace } from '../sessions/team-routing'
import type { Note } from '../records/model'
import { maxDraftLength, maxReplyLength } from '../../../../../shared/aibo/companion'
import { activeProfile } from './pinned-request'

export type ExternalTarget = {
  area: Area
  profileId: string
  worktreeId: string
  person: Colleague
}
export type AskOutcome = Exclude<BrainAnswer['status'], 'answered'> | 'unsaved' | 'saved'

export function connection(area: Area, personId: string) {
  const matches = area.externalBrains?.filter((item) => item.personId === personId)
  return matches?.length === 1 ? matches[0].registrationId : undefined
}

function targetArea({ profileId, worktreeId, person, area }: ExternalTarget) {
  const data = useAreas.getState()
  const app = useAppStore.getState()
  if (
    !isBrainKey(person.id) ||
    !activeProfile(app, profileId) ||
    data.profileId !== profileId ||
    !data.ready ||
    data.error ||
    data.conflict
  ) {
    return
  }
  const matches = data.areas.filter((item) => item.id === area.id)
  const current = matches[0]
  if (
    matches.length !== 1 ||
    !current ||
    current.archived ||
    current.binding !== area.binding ||
    current.instance !== area.instance ||
    current.projectId !== area.projectId ||
    !guideMember(current, person) ||
    current.missingBrains?.some((row) => row.person.id === person.id)
  ) {
    return
  }
  const workspace = teamWorkspace(app, current)
  if (workspace?.id === worktreeId && workspace.host === LOCAL_EXECUTION_HOST_ID) {
    return current
  }
  return undefined
}

export async function chooseExternal(target: ExternalTarget, entry?: BrainEntry): Promise<boolean> {
  if (entry && !isBrainRegistrationId(entry.registrationId)) {
    return false
  }
  const current = targetArea(target)
  if (!current || current !== target.area || useAreas.getState().pending) {
    return false
  }
  const personId = target.person.id
  const links = (current.externalBrains ?? []).filter((item) => item.personId !== personId)
  if (entry) {
    links.push({ personId, registrationId: entry.registrationId })
  }
  updateArea(current.id, { externalBrains: links })
  return (await checkAreaWrites()) && targetArea(target)?.externalBrains === links
}

function recordAnswer(
  target: ExternalTarget,
  entry: BrainEntry,
  id: string,
  request: string,
  quote: string
) {
  const { profileId, person, area } = target
  const label = translate('aibo.direct_reply_default_title', 'Reply from {{name}}', {
    name: person.name
  })
  const time = new Date().toLocaleString(getIntlLocale())
  const attribution = translate(
    'aibo.external_source',
    '{{person}} · External ACP · {{program}} · {{time}}',
    {
      person: person.name,
      program: `${entry.name} (${entry.id})`,
      time
    }
  )
  const note: Note = {
    id,
    versions: [],
    draft: {
      title: label,
      body: '',
      citation: attribution,
      directReply: {
        label,
        request,
        quote,
        attribution,
        external: {
          profileId,
          areaId: area.id,
          personId: person.id,
          registrationId: entry.registrationId
        }
      }
    }
  }
  updateArea(area.id, ({ records }) => ({
    records: { ...records, notes: [note, ...records.notes] }
  }))
}

export async function askExternal(
  target: ExternalTarget,
  entry: BrainEntry,
  text: string,
  requestId: string,
  stop: AbortController
): Promise<AskOutcome> {
  const { area, profileId, person } = target
  const { registrationId } = entry
  const { signal } = stop
  const bridge = window.aiboWorkspace
  const request = directSummary(text)
  const ask = parseBrainAsk({
    profileId,
    areaId: area.id,
    personId: person.id,
    registrationId,
    requestId,
    name: person.name,
    prompt: recipientPrompt(text.trim(), person)
  })
  const ready = () => {
    const current = targetArea(target)
    return (
      current &&
      !signal.aborted &&
      connection(current, person.id) === registrationId &&
      !current.records.notes.some((n) => n.id === requestId)
    )
  }
  if (
    !bridge?.askBrain ||
    !ask ||
    !request ||
    text.length > maxDraftLength ||
    !ready() ||
    useAreas.getState().pending
  ) {
    return 'unavailable'
  }
  const cancel = () => bridge.cancelBrainAsk(requestId)
  const check = () => {
    if (!ready()) {
      stop.abort()
    }
  }
  const detachArea = useAreas.subscribe(check)
  const detachApp = useAppStore.subscribe((next, prev) => {
    if (
      next.activeOrcaProfileId !== prev.activeOrcaProfileId ||
      next.orcaProfileSwitching !== prev.orcaProfileSwitching ||
      next.workspaceSessionReady !== prev.workspaceSessionReady ||
      !sameStructuredAgentSessionOwnerInputs(next, prev) ||
      next.activeWorkspaceExecutionHostId !== prev.activeWorkspaceExecutionHostId
    ) {
      check()
    }
  })
  signal.addEventListener('abort', cancel, { once: true })
  let result: BrainAnswer
  try {
    result = await bridge.askBrain(ask)
  } catch {
    return 'uncertain'
  } finally {
    signal.removeEventListener('abort', cancel)
    detachArea()
    detachApp()
  }
  if (result.status !== 'answered') {
    return result.status
  }
  if (
    !ready() ||
    result.requestId !== requestId ||
    !result.text.trim() ||
    result.text.length > maxReplyLength
  ) {
    return 'uncertain'
  }
  recordAnswer(target, entry, requestId, request, result.text)
  if (
    !(await checkAreaWrites()) ||
    !targetArea(target)?.records.notes.some((n) => n.id === requestId)
  ) {
    return 'unsaved'
  }
  return 'saved'
}
