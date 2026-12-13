import { useState } from 'react'
import { ArrowUpRight, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { ModelRetry } from './ModelRetry'
import { RequestedModel } from './RequestedModel'
import { ModelNotice } from '../colleagues/ModelNotice'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { maxDraftLength, maxGuidePromptLength } from '../../../../../shared/aibo/companion'
import { useAreas } from '../area-store'
import { useCatalog } from '../area-catalog'
import { openArea } from '../area-navigation'
import { stamp } from '../records/citation'
import { availableNotes } from '../knowledge/standards'
import { folderContext, type FolderRequest } from './folder-request'
import { GuideAttachments } from './GuideAttachments'
import { knowledgeText, selectedKnowledgeValid } from '../knowledge/model'
import { recipientPrompt } from '../sessions/delegation'
import { guideResume, type sendGuideRequest } from '../sessions/guide-delivery'
import { dispatchStatus, latestInChat } from '../sessions/open-dispatch'
import { useSessionAgents } from '../sessions/session-actions'
import { teamWorkspace } from '../sessions/team-routing'
import { closeGuide, type Draft } from './entry'
import { visitChat, useStatusLabel } from './GuideHistory'
import { destinationLabel, type Destination } from './GuidePeople'

export type Proposal = Parameters<typeof sendGuideRequest>[0]
type Props = {
  target: Destination
  text: string
  profile: string
  folder?: FolderRequest
  busy: boolean
  blocked: boolean
  modelFailure?: string
  onModelReady: () => void
  onEdit: () => void
  afterEdit?: Draft['afterEdit']
  change: () => void
  send: (proposal: Proposal) => void
}

export function GuideTarget(props: Props) {
  const t = useTranslate()
  const { links } = useCatalog()
  const {
    target: { area, person },
    change
  } = props
  const workspace = useAppStore((s) => teamWorkspace(s, area, links))
  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium wrap-anywhere">
            {person.name} ·{' '}
            {t('aibo.guide_brain_label', 'Brain {{agent}}', {
              agent: structuredAgentLabel(person.agent)
            })}
          </p>
          <p className="text-xs text-muted-foreground wrap-anywhere">
            {destinationLabel(area, workspace?.title)}
          </p>
        </div>
        <Button
          variant="ghost-inset"
          size="sm"
          type="button"
          disabled={props.blocked}
          onClick={change}
        >
          {t('aibo.guide_change', 'Change colleague')}
        </Button>
      </div>
      {person.instructions.trim() && (
        <div className="rounded-md bg-muted px-3 py-2 text-xs wrap-anywhere whitespace-pre-wrap">
          <span className="font-medium">{t('aibo.guide_instructions', 'Their instructions')}</span>
          <p className="mt-1 select-text">{person.instructions.trim()}</p>
        </div>
      )}
      {workspace ? (
        <Conversation {...props} workspace={workspace} />
      ) : (
        <DialogError>
          {t('aibo.team_route_unlinked', 'Check the connected workspace and host.')}
        </DialogError>
      )}
    </div>
  )
}

function Conversation({
  target: { person, area },
  text,
  profile,
  folder,
  workspace,
  modelFailure,
  onModelReady,
  onEdit,
  afterEdit,
  send,
  busy,
  blocked
}: Props & Pick<Proposal, 'workspace'>) {
  const t = useTranslate()
  const areas = useAreas((s) => s.areas)
  const agents = useSessionAgents(workspace.id, true)
  const labels = useStatusLabel()
  const { links } = useCatalog()
  const candidates = area.dispatches.filter(
    (row) => row.directLabel && row.personId === person.id && latestInChat(area, row)
  )
  const latest = useAppStore((s) => guideResume(s, workspace, area, areas, person))
  const target = JSON.stringify([
    profile,
    area.id,
    workspace.instance,
    workspace.host,
    person.id,
    person.agent,
    person.chatModel
  ])
  const [choice, setChoice] = useState<{ target: string; value: string }>()
  const newChat = t('aibo.guide_start', 'Start a new chat')
  const select = t('aibo.guide_chat', 'Conversation')
  const explicitNew =
    /(?:새(?:로운)?\s*(?:대화|채팅|세션)|\bnew (?:conversation|session|chat)\b)/iu.test(text)
  const defaultChoice =
    !candidates.length || explicitNew || person.chatModel
      ? 'new'
      : candidates.length === 1 && latest
        ? latest.token
        : 'choose'
  const token = choice?.target === target ? choice.value : afterEdit ? 'choose' : defaultChoice
  const resume = useAppStore((s) =>
    token === 'new' || token === 'choose'
      ? undefined
      : guideResume(s, workspace, area, areas, person, token)
  )
  const status = useAppStore((s) =>
    resume ? dispatchStatus(s, links, areas, area, resume) : undefined
  )
  const missing = token !== 'new' && token !== 'choose' && !resume
  const waiting = status === 'working' || status === 'waiting' || status === 'blocked'
  const unavailable = agents?.host !== workspace.host || !agents.chats.includes(person.agent)
  const channels = useAreas((s) => s.channels)
  const [attachments, setAttachments] = useState<{ target: string; keys: string[] }>()
  const [confirmed, setConfirmed] = useState<string>()
  const recipient = JSON.stringify([
    profile,
    workspace.key,
    workspace.host,
    workspace.instance,
    person.chatModel,
    token,
    resume?.sessionId,
    resume?.createdAt
  ])
  const knowledgeKeys = attachments?.keys ?? []
  const changed = knowledgeKeys.length > 0 && attachments?.target !== recipient
  const notes = knowledgeKeys.length ? availableNotes(area.records.notes, channels) : []
  const valid = !changed && selectedKnowledgeValid(notes, knowledgeKeys)
  const files =
    folder && (folderContext(folder, { profileId: profile, area, person, workspace }) ?? '')
  const context = [files, valid && knowledgeText(notes, knowledgeKeys)].filter(Boolean).join('\n\n')
  const prompt = recipientPrompt(text.trim(), person, context)
  const canReview = valid && files !== '' && (!!context || !!person.instructions.trim())
  const tooLong = text.length > maxDraftLength || prompt.length > maxGuidePromptLength
  const modelError = token === 'new' ? modelFailure : undefined
  const canSend =
    !modelError &&
    valid &&
    (!folder || (!!files && confirmed === recipient)) &&
    !blocked &&
    !missing &&
    !waiting &&
    token !== 'choose' &&
    !unavailable &&
    !tooLong &&
    !!text.trim()
  const fail = t('aibo.team_result_changed', 'Check the original area and chat connection.')
  const location = () => {
    closeGuide()
    openArea(area.id, 'sessions')
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) {
          send({
            profileId: profile,
            area,
            workspace,
            person,
            agents,
            text,
            knowledgeKeys,
            folder,
            resumeToken: resume?.token
          })
        }
      }}
      data-aibo-guide-send
    >
      {afterEdit && token === 'choose' && (
        <DialogWarning>
          {afterEdit === 'removed'
            ? t(
                'aibo.guide_edit_removed',
                'The recipient changed, so file paths were removed. Choose a chat and reselect any records.'
              )
            : t(
                'aibo.guide_edit_review',
                'Choose a chat before sending. Reselect any records and check any attached file paths.'
              )}
        </DialogWarning>
      )}
      <GuideAttachments
        area={area}
        person={person}
        workspace={workspace}
        channels={channels}
        text={text}
        blocked={blocked || (!!afterEdit && token === 'choose')}
        changed={changed}
        knowledgeKeys={knowledgeKeys}
        onChange={(keys) => setAttachments({ target: recipient, keys })}
        prompt={canReview ? prompt : undefined}
        files={files}
        canConfirm={!missing && token !== 'choose' && !unavailable}
        checked={confirmed === recipient}
        onCheck={(checked) => setConfirmed(checked ? recipient : undefined)}
      />
      <div className="flex gap-2 items-center">
        <Select
          disabled={blocked}
          value={token}
          onValueChange={(value) => {
            setConfirmed(undefined)
            setChoice({ target, value })
          }}
        >
          <SelectTrigger aria-label={select} className="w-full min-w-0 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {token === 'choose' && (
              <SelectItem disabled value="choose">
                {t('aibo.guide_pick_chat', 'Choose a chat to continue, or start a new one')}
              </SelectItem>
            )}
            <SelectItem value="new">{newChat}</SelectItem>
            {candidates.map((row) => (
              <SelectItem key={row.token} value={row.token}>
                {stamp(row.at)} · {row.directLabel}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {resume && (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            variant="ghost-inset"
            onClick={() => visitChat({ area, row: resume, profile }, () => closeGuide(), fail)}
          >
            <ArrowUpRight />
            {t('aibo.guide_visit', 'Open chat')}
          </Button>
        )}
      </div>
      {!missing && <ModelNotice model={person.chatModel} fresh={!resume} />}
      {resume && <RequestedModel area={area} row={resume} />}
      {modelError && person.chatModel && (
        <ModelRetry
          message={modelError}
          workspace={workspace}
          agent={person.agent}
          model={person.chatModel}
          disabled={blocked || unavailable}
          onReady={onModelReady}
          onEdit={onEdit}
        />
      )}
      {missing && (
        <DialogError>
          {t(
            'aibo.guide_closed',
            'This chat is no longer available. Choose another or start a new one.'
          )}
        </DialogError>
      )}
      {tooLong && (
        <DialogError>
          {t(
            'aibo.guide_length',
            'Keep your message within 3,000 characters and the full request, including the name, role, records and copy paths, within 12,000.'
          )}
        </DialogError>
      )}
      {waiting && <DialogWarning>{labels[status]}</DialogWarning>}
      {!agents ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t('aibo.checking_agents_cd0530', 'Checking agents…')}
        </p>
      ) : (
        unavailable && (
          <DialogError>
            {t('aibo.assign_no_brain', 'This brain is currently unavailable.')}
          </DialogError>
        )
      )}
      <p className="text-xs text-muted-foreground">
        {t(
          'aibo.guide_external',
          'The request, instructions and any records you select may be sent to an external service.'
        )}
        {resume && ' '}
        {resume && t('aibo.guide_context', 'The existing conversation will also be in context.')}
      </p>
      <div className="flex flex-wrap justify-between gap-2">
        <Button type="button" variant="ghost-muted" size="sm" disabled={busy} onClick={location}>
          {t('aibo.guide_view_area', 'View sessions')}
          <ArrowUpRight />
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={!canSend}
          className="h-auto min-h-8 max-w-full whitespace-normal wrap-anywhere"
        >
          <Send />
          {busy
            ? t('aibo.team_form_sending', 'Sending…')
            : resume
              ? t('aibo.guide_continue', 'Continue with {{name}}', { name: person.name })
              : t('aibo.guide_assign', 'Assign to {{name}}', { name: person.name })}
        </Button>
      </div>
    </form>
  )
}
