import { useId, useState } from 'react'
import { Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { ModelNotice } from '../colleagues/ModelNotice'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { maxDraftLength } from '../../../../../shared/aibo/companion'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { SessionTab } from './area-session-tabs'
import type { SessionAgents } from './session-actions'
import { usePromptBuffer, clearPromptBuffer } from './draft-buffer'
import { openArea } from '../area-navigation'
import { useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { KnowledgePicker } from '../knowledge/KnowledgePicker'
import { knowledgeText, selectedKnowledgeValid } from '../knowledge/model'
import { availableNotes } from '../knowledge/standards'
import { currentOrigin, routeForPerson, recipientPrompt, suggestedPerson } from './delegation'
import { useTranslate } from '@/i18n/use-translate'

export type PromptDestination = { agent: TuiAgent } | { tab: Tab }

type PromptProps = {
  area: Area
  draft?: string
  onClearDraft?: () => void
  agents: SessionAgents
  sessions: SessionTab[]
  disabled: boolean
  sending: boolean
  onSend: (
    destination: PromptDestination,
    prompt: string,
    clear: () => void,
    person: Colleague | undefined,
    keys: string[]
  ) => void
}

export function SessionPrompt({
  area,
  draft,
  onClearDraft,
  agents,
  sessions,
  disabled,
  sending,
  onSend
}: PromptProps) {
  const t = useTranslate()
  const promptId = useId()
  const [prompt, setPrompt] = usePromptBuffer(area)
  const [boundTo, setBoundTo] = useState<string>()
  const [pick, setPick] = useState<string>()
  const [selected, setSelected] = useState<string[]>([])
  const [freshChoice, setFresh] = useState<{ target: string; fresh: boolean }>()
  const spinning = useDeferredPending(sending)
  const chats = sessions.filter((session) => session.tab.contentType === 'agent-session')
  const { people, dispatches, draftOrigin: origin } = area
  const areas = useAreas((s) => s.areas)
  const channels = useAreas((s) => s.channels)
  const current = currentOrigin(area, channels, origin)
  const shared = (tab: Tab) =>
    areas.some((other) => other.id !== area.id && other.linkedIds.includes(tab.id))
  const mention = prompt.trimStart().startsWith('@') ? prompt.trimStart().split('\n')[0] : undefined
  const hint = mention ?? (origin?.kind === 'tickets' ? origin.suggested : undefined)
  const suggested = suggestedPerson(people, hint)
  const auto = agents?.chats[0]
  const value =
    pick ?? (suggested ? `colleague:${suggested.id}` : hint ? '' : auto ? `new:${auto}` : '')
  const person = people.find((p) => `colleague:${p.id}` === value)
  const prior =
    person &&
    routeForPerson(
      dispatches,
      chats.filter((s) => !shared(s.tab)),
      person,
      origin
    )
  const chatTarget = JSON.stringify([
    area.id,
    origin,
    person?.id,
    person?.name,
    person?.instructions,
    person?.agent,
    person?.chatModel,
    agents?.host,
    prior?.tab.id,
    prior?.tab.entityId,
    prior?.tab.createdAt,
    prior?.tab.executionHostId
  ])
  const fresh = freshChoice?.target === chatTarget ? freshChoice.fresh : !!person?.chatModel
  const agent = agents?.chats.find((id) => (person ? person.agent === id : `new:${id}` === value))
  const tab = person
    ? !fresh && prior
      ? prior.tab
      : undefined
    : chats.find((session) => `linked:${session.id}` === value)?.tab
  const destination = tab ? { tab } : agent ? { agent } : null
  const available = Boolean(agents?.chats.length || chats.length || people.length)
  const recipient = JSON.stringify([
    person?.id,
    person?.name,
    person?.instructions,
    person?.chatModel,
    tab?.agentSessionAgent ?? agent,
    tab?.executionHostId ?? agents?.host,
    tab?.id,
    tab?.entityId,
    tab?.createdAt,
    tab && shared(tab)
  ])
  const reassigned = selected.length > 0 && boundTo !== recipient
  const notes = selected.length ? availableNotes(area.records.notes, channels) : []
  const valid = current && !reassigned && selectedKnowledgeValid(notes, selected)
  const context = valid ? knowledgeText(notes, selected) : ''
  const companion = typeof window !== 'undefined' && !!window.aiboWorkspace
  const text = prompt.trim() && valid ? recipientPrompt(prompt.trim(), person, context) : ''
  const tooLong = text.length > maxDraftLength
  function handToCompanion(): void {
    if (window.aiboWorkspace && text && !tooLong && !disabled) {
      window.dispatchEvent(new CustomEvent('aibo-companion-draft', { detail: text }))
    }
  }
  function clear(): void {
    clearPromptBuffer(area)
    setSelected([])
    if (draft !== undefined) {
      onClearDraft?.()
    }
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (destination && !disabled && text) {
          onSend(destination, text, clear, person, selected)
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={promptId}>{t('aibo.ask_an_agent_ec4af1', 'Ask an agent')}</Label>
        <Select
          value={person || destination ? value : ''}
          onValueChange={(v) => {
            setPick(v)
            setFresh(undefined)
          }}
          disabled={disabled || !available}
        >
          <SelectTrigger
            size="sm"
            density="compact"
            aria-label={t(
              'aibo.agent_or_linked_chat_to_0110b9',
              'Agent or linked chat to receive your request'
            )}
            className="min-w-0 max-w-full"
          >
            <SelectValue
              placeholder={
                agents || available
                  ? t('aibo.choose_chat_4b0161', 'Choose chat')
                  : t('aibo.checking_agents_cd0530', 'Checking agents…')
              }
            />
          </SelectTrigger>
          <SelectContent position="popper" align="end" className="max-w-sm">
            {people.length > 0 && (
              <SelectGroup>
                <SelectLabel>{t('aibo.assign_colleagues', 'Colleagues')}</SelectLabel>
                {people.map((p) => (
                  <SelectItem key={p.id} value={`colleague:${p.id}`}>
                    <span className="block truncate">
                      {p.name} · {structuredAgentLabel(p.agent)}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {agents && agents.chats.length > 0 && (
              <SelectGroup>
                <SelectLabel>{t('aibo.new_chat_89ca7d', 'New chat')}</SelectLabel>
                {agents.chats.map((id) => (
                  <SelectItem key={id} value={`new:${id}`}>
                    {structuredAgentLabel(id)} {t('aibo.new_chat_a26f61', '· New chat')}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {chats.length > 0 && (
              <SelectGroup>
                <SelectLabel>{t('aibo.linked_chats_9ce55c', 'Linked chats')}</SelectLabel>
                {chats.map((session) => (
                  <SelectItem key={session.id} value={`linked:${session.id}`}>
                    <span className="block truncate">
                      {structuredAgentLabel(session.agent)} · {session.title}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>
      </div>
      {origin && (
        <p className="truncate text-xs text-muted-foreground">
          {t('aibo.assign_source', 'Requested from {{title}}', { title: origin.title })}
        </p>
      )}
      {person && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            {tab && prior
              ? t('aibo.assign_reuse', 'Continue in {{chat}}', { chat: prior.title })
              : agent
                ? t('aibo.assign_new', 'Start a new chat for {{name}}', { name: person.name })
                : t('aibo.assign_no_brain', 'This brain is currently unavailable.')}
          </span>
          {person.chatModel && <ModelNotice model={person.chatModel} fresh={!tab} />}
          {prior && agent && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => setFresh({ target: chatTarget, fresh: !fresh })}
            >
              {fresh
                ? t('aibo.assign_resume', 'Continue prior chat')
                : t('aibo.assign_start_fresh', 'Start fresh')}
            </Button>
          )}
        </div>
      )}
      <Textarea
        id={promptId}
        rows={draft ? 7 : 4}
        placeholder={t(
          'aibo.what_would_you_like_the_bb15a0',
          'What would you like the agent to do?'
        )}
        className="resize-y"
        disabled={sending}
        value={prompt}
        onChange={(event) => {
          const next = event.currentTarget.value
          if (mention && !next.trimStart().startsWith('@')) {
            setPick('')
          } else if (
            next.trimStart().startsWith('@') &&
            next.trimStart().split(/\s/u)[0] !== prompt.trimStart().split(/\s/u)[0]
          ) {
            setPick(undefined)
          }
          setPrompt(next)
        }}
      />
      <KnowledgePicker
        area={area}
        personId={person?.id}
        channels={channels}
        query={prompt}
        value={selected}
        onChange={(ids) => {
          setSelected(ids)
          setBoundTo(recipient)
        }}
        disabled={disabled || reassigned}
      />
      {!current && origin && (
        <p role="alert" className="text-xs text-destructive">
          {t('aibo.assign_outdated', 'The original request changed. Start again from the source.')}
          <Button
            type="button"
            variant="link-quiet"
            size="xs"
            onClick={() => openArea(area.id, origin.kind, origin.id)}
          >
            {t('aibo.assign_open', 'Open source')}
          </Button>
        </p>
      )}
      {tab && shared(tab) && (
        <p className="text-xs text-muted-foreground">
          {t(
            'aibo.assign_shared',
            'This chat is also linked in another area. The chat history will be shared.'
          )}
        </p>
      )}
      {reassigned && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
        >
          {t(
            'aibo.assign_target',
            'The recipient or chat changed. Review the selected references again.'
          )}
          <Button type="button" size="xs" variant="outline" onClick={() => setSelected([])}>
            {t('aibo.assign_unselect', 'Clear references')}
          </Button>
          {destination && (
            <Button type="button" size="xs" variant="outline" onClick={() => setBoundTo(recipient)}>
              {t('aibo.assign_reapprove', 'Attach to this recipient')}
            </Button>
          )}
        </div>
      )}
      {text && (person || selected.length > 0) && (
        <details className="min-w-0 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {t('aibo.assign_preview', 'Review request and references')}
          </summary>
          <p className="scrollbar-sleek mt-2 max-h-60 select-text overflow-y-auto whitespace-pre-wrap break-words">
            {text}
          </p>
        </details>
      )}
      <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
        <p>
          {agents && !available
            ? t(
                'aibo.check_agent_settings_under_new_73b309',
                'Check agent settings under New session or link an open chat.'
              )
            : agents && !destination
              ? t('aibo.choose_an_available_chat_9ebb41', 'Choose an available chat.')
              : t(
                  'aibo.remove_any_passwords_and_api_d0dfe5',
                  'Remove any passwords and API keys before sending.'
                )}
        </p>
        {companion && tooLong && (
          <p>
            {t(
              'aibo.shorten_your_draft_to_3000_d28e99',
              'Shorten your draft to 3,000 characters or fewer before sending it to Aibo.'
            )}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {draft !== undefined && (
          <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={clear}>
            {t('aibo.clear_draft_27694d', 'Clear draft')}
          </Button>
        )}
        {companion && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !text || tooLong}
            onClick={handToCompanion}
          >
            {t('aibo.send_draft_to_aibo_2fac19', 'Send draft to Aibo')}
          </Button>
        )}
        <Button type="submit" size="sm" disabled={disabled || !destination || !text}>
          {spinning ? <LoadingSpinner className="size-4" /> : <Send />}
          {t('aibo.send_request_80ab0c', 'Send request')}
        </Button>
      </div>
    </form>
  )
}
