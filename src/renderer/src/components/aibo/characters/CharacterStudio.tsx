import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { updateArea, type Area } from '../area-store'
import type { Edit } from '../colleagues/ColleagueEditor'
import { RestoreColleagues } from '../colleagues/RestoreColleagues'
import type { Colleague } from '../colleagues/model'
import { useSessionAgents } from '../sessions/session-actions'
import { savePeople } from '../sessions/delegation'
import { amadeusFocus, StudioSlot } from '../companion/CompanionSlots'

import { StudioCharacter } from './StudioCharacter'
import { ExternalActivity } from './ExternalActivity'
import { CharacterExchange } from './exchange/CharacterExchange'

type Props = { area: Area; worktreeId: string; focusId?: string }

export default function CharacterStudio({ area, worktreeId, focusId }: Props) {
  const t = useTranslate()
  const agents = useSessionAgents(worktreeId, true)
  const desktop = !!window.aiboWorkspace
  const [installed, showInstalled] = useState(desktop && focusId === amadeusFocus)
  const [selected, select] = useState(focusId ?? area.companionId)
  const [priorFocus, rememberFocus] = useState(focusId)
  const [edit, setEdit] = useState<Edit>()
  const [busy, setBusy] = useState(false)
  if (!edit && priorFocus !== focusId) {
    rememberFocus(focusId)
    if (focusId) {
      showInstalled(desktop && focusId === amadeusFocus)
      select(focusId)
    }
  }
  const person = area.people.find((p) => p.id === selected) ?? area.people[0]
  const stage = installed && !edit
  const active = edit?.draft ?? person
  const empty = !stage && !active
  const add = () => {
    setEdit({
      draft: {
        id: createNonSecureContextUuid(),
        name: '',
        agent:
          area.defaultBrain && agents?.chats.includes(area.defaultBrain)
            ? area.defaultBrain
            : (agents?.chats[0] ?? 'codex'),
        instructions: ''
      }
    })
  }
  const save = (value: Colleague) => {
    updateArea(area.id, (current) =>
      savePeople(
        current,
        edit?.original
          ? current.people.map((row) => (row.id === value.id ? value : row))
          : [...current.people, value]
      )
    )
    showInstalled(false)
    select(value.id)
    setEdit(undefined)
  }
  return (
    <section
      className="@container/cast overflow-y-auto scrollbar-sleek min-h-0 h-full"
      aria-label={t('aibo.cast_title', 'Character studio')}
    >
      <div className="max-w-5xl mx-auto p-4 @3xl/cast:p-6 space-y-5">
        <div
          className={
            empty
              ? 'flex flex-wrap justify-center items-center gap-2 min-w-0'
              : 'flex flex-wrap items-center gap-2 min-w-0'
          }
        >
          <h2 className="mr-auto font-semibold text-base">
            {t('aibo.cast_title', 'Character studio')}
          </h2>
          {empty && !area.missingBrains?.length && (
            <div className="flex w-full min-w-0 flex-col items-center gap-3 pb-3 pt-16 text-center break-keep wrap-anywhere">
              <UserPlus className="size-8 text-muted-foreground" />
              <p className="text-base font-semibold">
                {t('aibo.cast_start', 'Who will work beside you in {{area}}?', {
                  area: area.title
                })}
              </p>
              <p className="text-sm max-w-md text-balance text-muted-foreground">
                {t(
                  'aibo.cast_explain',
                  'Create a character or import a .aibo-character file. Choose an installed chat agent as the brain. You can add an image or VRM later.'
                )}
              </p>
              {!agents && (
                <p role="status" className="text-xs text-muted-foreground">
                  {t('aibo.checking_agents_cd0530', 'Checking agents…')}
                </p>
              )}
            </div>
          )}
          {person && (
            <Select
              value={stage ? '' : person.id}
              disabled={!!edit}
              onValueChange={(id) => {
                if (area.people.some((p) => p.id === id)) {
                  select(id)
                  showInstalled(false)
                }
              }}
            >
              <SelectTrigger
                aria-label={t('aibo.cast_choose', 'Select a colleague')}
                size="sm"
                className="max-w-52 min-w-0"
              >
                <SelectValue placeholder={t('aibo.cast_choose', 'Select a colleague')} />
              </SelectTrigger>
              <SelectContent position="popper">
                {area.people.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            size="sm"
            type="button"
            variant={active ? 'outline' : 'default'}
            onClick={add}
            disabled={!!edit || !agents}
          >
            <UserPlus />
            {t('aibo.cast_new', 'New character')}
          </Button>
          {!edit && (
            <CharacterExchange
              area={area}
              worktreeId={worktreeId}
              person={stage ? undefined : person}
              agents={agents}
              onAdded={(id) => {
                select(id)
                showInstalled(false)
              }}
            />
          )}
          {desktop && (
            <Button
              type="button"
              variant={stage ? 'secondary' : 'outline'}
              size="sm"
              aria-pressed={stage}
              disabled={!!edit}
              onClick={() => showInstalled(!stage)}
            >
              {stage
                ? t('aibo.performer_switch', 'View area colleagues')
                : t('aibo.performer_local', 'Amadeus on this PC')}
            </Button>
          )}
        </div>
        {!stage && !edit && person && (
          <ExternalActivity area={area} selected={person.id} onSelect={select} />
        )}
        {!stage && !edit && (
          <RestoreColleagues
            area={area}
            agents={agents}
            worktreeId={worktreeId}
            onRestore={select}
          />
        )}
        {stage ? (
          <StudioSlot areaId={area.id} />
        ) : active ? (
          <StudioCharacter
            worktreeId={worktreeId}
            key={active.id + (edit ? 'editing' : 'saved')}
            area={area}
            person={active}
            editor={edit ? { edit, agents, busy, setBusy, setEdit, save } : undefined}
            edit={() => setEdit({ draft: active, original: active })}
          />
        ) : null}
        {!stage && active && (
          <p className="text-xs text-muted-foreground border-t pt-3">
            {t('aibo.cast_scope', 'Device voices and Amadeus settings stay on this computer.')}
          </p>
        )}
      </div>
    </section>
  )
}
