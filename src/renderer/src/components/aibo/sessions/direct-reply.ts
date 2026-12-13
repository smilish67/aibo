import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { maxReplyLength } from '../../../../../shared/aibo/companion'
import { workspaceKeyOfRow } from '../../../../../shared/workspace/identity/workspace-scope'
import { useNavigation, workspaceArea } from '../area-navigation'
import { checkAreaWrites, updateArea, useAreas } from '../area-store'
import type { Note } from '../records/model'
import { readDelegatedReplyReceipt } from './delegated-reply'
import { guideChat } from './guide-routing'
import { activeSession, type DispatchRef } from './open-dispatch'
import { SessionProblem } from './session-html'

export type DirectReply = Readonly<{
  profileId: string
  noteId: string
  request: string
  quote: string
  title: string
  citation: string
  proof: string
}>

export class DirectReplyUnconfirmed extends SessionProblem {
  constructor() {
    super(
      translate(
        'aibo.direct_reply_unconfirmed',
        'Could not confirm the save. Check the area for a save error or an existing draft.'
      )
    )
  }
}

function digest(fields: unknown[]): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(fields))))
}

export function directReplyId({ profileId, area, row }: DispatchRef): string {
  return digest(['aibo-direct-reply-v1', profileId, area.id, row.token])
}

function changed(): SessionProblem {
  return new SessionProblem(
    translate('aibo.direct_reply_changed', 'The request or reply changed. Check the original chat.')
  )
}

function directContext(ref: DispatchRef) {
  const { profileId, row } = ref
  if (
    !profileId ||
    !row.directLabel ||
    !row.clientMessageId ||
    !row.personId ||
    row.setup ||
    row.origin ||
    row.groupId ||
    ref.viewer.id !== ref.area.id
  ) {
    throw changed()
  }
  const { area, areas, state, tab, workspace, status } = activeSession(ref)
  const person = ref.area.people.find((p) => p.id === row.personId)
  const front = selectActiveTabForWorktree(state, workspace.id)
  const visible = workspaceArea(
    areas,
    workspace,
    front?.contentType === 'aibo' ? front.entityId : undefined,
    useNavigation.getState().selected[workspace.key]
  )
  if (
    state.activeView !== 'terminal' ||
    state.activePendingCreationId ||
    (state.activeWorkspaceKey && state.activeWorkspaceKey !== workspaceKeyOfRow(workspace.id)) ||
    visible !== area ||
    area.title !== ref.area.title ||
    area.project !== ref.area.project ||
    area.instance !== workspace.instance ||
    (status !== 'done' && status !== 'open') ||
    !person ||
    guideChat(state, area, areas, person, row.token)?.row !== row ||
    areas.some((a) =>
      a.dispatches.some(
        (d) =>
          d !== row &&
          d.host === row.host &&
          d.sessionId === row.sessionId &&
          (a.id !== area.id || d.clientMessageId === row.clientMessageId)
      )
    )
  ) {
    throw changed()
  }
  const proof = digest([
    profileId,
    area.id,
    area.binding,
    area.projectId,
    area.instance,
    area.title,
    area.project,
    row.token,
    row.clientMessageId,
    row.at,
    row.sender,
    row.agent,
    row.personId,
    row.host,
    row.worktreeId,
    row.sessionId,
    row.tabId,
    row.createdAt,
    row.directLabel
  ])
  return {
    area,
    tab,
    proof,
    profileId,
    request: row.directLabel,
    clientMessageId: row.clientMessageId
  }
}

export async function readDirectReply(ref: DispatchRef, signal: AbortSignal): Promise<DirectReply> {
  if (signal.aborted) {
    throw changed()
  }
  const { profileId, request, clientMessageId, tab, proof } = directContext(ref)
  const { row } = ref
  const invalidated = new AbortController()
  const active = AbortSignal.any([signal, invalidated.signal])
  // A profile or area can switch away and back while journal history is in flight.
  const check = () => {
    try {
      if (directContext(ref).proof !== proof) {
        invalidated.abort()
      }
    } catch {
      invalidated.abort()
    }
  }
  const stopArea = useAreas.subscribe(check)
  const stopApp = useAppStore.subscribe((next, prev) => {
    if (
      next.activeOrcaProfileId !== prev.activeOrcaProfileId ||
      next.orcaProfileSwitching !== prev.orcaProfileSwitching ||
      next.workspaceSessionReady !== prev.workspaceSessionReady ||
      next.activeWorktreeId !== prev.activeWorktreeId ||
      next.activeWorkspaceExecutionHostId !== prev.activeWorkspaceExecutionHostId ||
      next.activePendingCreationId !== prev.activePendingCreationId ||
      next.activeView !== prev.activeView
    ) {
      invalidated.abort()
    }
  })
  const stopNavigation = useNavigation.subscribe(check)
  try {
    const reply = await readDelegatedReplyReceipt(tab, row.token, active, clientMessageId).catch(
      () => {
        throw new SessionProblem(
          translate('aibo.assign_read_error', 'Could not load this reply. Check the original chat.')
        )
      }
    )
    if (
      active.aborted ||
      directContext(ref).proof !== proof ||
      !reply.text.trim() ||
      reply.text.length > maxReplyLength
    ) {
      throw changed()
    }
    return Object.freeze({
      profileId,
      noteId: directReplyId(ref),
      request,
      quote: reply.text,
      title: translate('aibo.direct_reply_default_title', 'Reply from {{name}}', {
        name: row.sender
      }),
      citation: translate(
        'aibo.direct_reply_citation',
        'Direct reply from {{name}} · {{agent}} · Requested {{time}}',
        {
          name: row.sender,
          agent: isTuiAgent(row.agent) ? structuredAgentLabel(row.agent) : row.agent,
          time: new Date(row.at).toLocaleString(getIntlLocale())
        }
      ),
      proof: digest([proof, reply.receipt])
    })
  } finally {
    stopNavigation()
    stopApp()
    stopArea()
  }
}

const pending = new Set<string>()

export async function saveDirectReply(
  ref: DispatchRef,
  review: DirectReply,
  edits: { title: string; body: string },
  signal: AbortSignal
): Promise<string> {
  const title = edits.title.trim()
  const body = edits.body.trim()
  if (!title || edits.title.length > 300 || edits.body.length > maxReplyLength) {
    throw new SessionProblem(translate('aibo.direct_reply_edits', 'Check the title and body.'))
  }
  const id = directReplyId(ref)
  if (review.noteId !== id || pending.has(id)) {
    throw changed()
  }
  pending.add(id)
  try {
    const current = await readDirectReply(ref, signal)
    const { area } = directContext(ref)
    if (
      signal.aborted ||
      current.proof !== review.proof ||
      current.quote !== review.quote ||
      current.request !== review.request ||
      current.citation !== review.citation ||
      current.profileId !== review.profileId ||
      current.noteId !== id
    ) {
      throw changed()
    }
    if (area.records.notes.some((note) => note.id === id)) {
      throw new SessionProblem(
        translate('aibo.direct_reply_exists', 'This reply is already in Arcadia.')
      )
    }
    const note: Note = {
      id,
      versions: [],
      draft: {
        title,
        body,
        citation: current.citation,
        directReply: {
          request: current.request,
          quote: current.quote,
          attribution: current.citation,
          label: current.title
        }
      }
    }
    // Failed writes remain in area-store's recovery queue under the same note id.
    updateArea(area.id, ({ records }) => ({
      records: { ...records, notes: [note, ...records.notes] }
    }))
    if (!(await checkAreaWrites())) {
      throw new DirectReplyUnconfirmed()
    }
    if (signal.aborted || !directContext(ref).area.records.notes.some((n) => n.id === id)) {
      throw changed()
    }
    return id
  } finally {
    pending.delete(id)
  }
}
