import { useCallback, useState } from 'react'
import { Pencil, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { updateArea, type Area } from '../area-store'
import { ColleagueEditor, type Edit } from '../colleagues/ColleagueEditor'
import type { Colleague } from '../colleagues/model'
import { useSessionAgents } from '../sessions/session-actions'
import { savePeople } from '../sessions/delegation'
import { CharacterFace, type Mood } from './CharacterFace'
import { CharacterActions } from './CharacterActions'
import { CharacterReply, useActivity } from './CharacterReply'
import StageEditor from './StageEditor'
import { amadeusFocus, StudioSlot } from '../companion/CompanionSlots'
import { defaultVoice } from './voice'

type Props = { area: Area; worktreeId: string; focusId?: string }

export default function CharacterStudio({ area, worktreeId, focusId }: Props) {
  const t = useTranslate()
  const agents = useSessionAgents(worktreeId, true)
  const desktop = !!window.aiboWorkspace
  const [installed, showInstalled] = useState(
    desktop && (focusId === amadeusFocus || (!focusId && !area.people.length))
  )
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
        <div className="flex flex-wrap gap-2 items-center min-w-0">
          <h2 className="mr-auto font-semibold text-base">
            {t('aibo.cast_title', 'Character studio')}
          </h2>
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
        </div>
        {stage ? (
          <StudioSlot areaId={area.id} />
        ) : !active ? (
          <div className="flex flex-col items-center justify-center gap-4 py-16">
            <UserPlus className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">
              {t('aibo.cast_start', 'Who will work beside you in {{area}}?', { area: area.title })}
            </p>
            <p className="text-sm max-w-md text-center text-muted-foreground">
              {t(
                'aibo.cast_explain',
                'Create a colleague here. Choose an installed chat agent as their brain and add your own image or VRM file.'
              )}
            </p>
            {!agents && (
              <p role="status" className="text-xs text-muted-foreground">
                {t('aibo.checking_agents_cd0530', 'Checking agents…')}
              </p>
            )}
          </div>
        ) : (
          <Character
            key={active.id + (edit ? 'editing' : 'saved')}
            area={area}
            person={active}
            editor={edit ? { edit, agents, busy, setBusy, setEdit, save } : undefined}
            edit={() => setEdit({ draft: active, original: active })}
          />
        )}
        {!stage && (
          <p className="text-xs text-muted-foreground border-t pt-3">
            {t(
              'aibo.cast_scope',
              'The model and device voice stay on this computer. The connected Amadeus keeps its own Live2D and voice settings.'
            )}
          </p>
        )}
      </div>
    </section>
  )
}

type Editor = {
  edit: Edit
  agents: ReturnType<typeof useSessionAgents>
  busy: boolean
  setBusy: (next: boolean) => void
  setEdit: (next?: Edit) => void
  save: (person: Colleague) => void
}
function Character({
  area,
  person,
  editor,
  edit
}: {
  area: Area
  person: Colleague
  editor?: Editor
  edit: () => void
}) {
  const t = useTranslate()
  const [expression, pose] = useState<Mood>('idle')
  const [audio, animate] = useState({ speaking: false, intensity: 0 })
  const onSpeech = useCallback(
    (speaking: boolean, intensity: number) => animate({ speaking, intensity }),
    []
  )
  const { row, status } = useActivity(area, person)
  const value = person.character ?? {
    line: t('aibo.cast_sample', 'Shall we pick up where we left off?'),
    voice: defaultVoice
  }
  const presets = [
    ['idle', t('aibo.cast_idle', 'At rest')],
    ['listening', t('aibo.cast_attention', 'Listening')],
    ['thinking', t('aibo.cast_thinking', 'Thinking')],
    ['happy', t('aibo.cast_happy', 'Happy')]
  ] as const
  const name = person.name.trim() || t('aibo.cast_new', 'New character')
  const mood = audio.speaking
    ? 'speaking'
    : !editor && status === 'working'
      ? 'thinking'
      : expression
  return (
    <div className="grid min-w-0 gap-5 @2xl/cast:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="space-y-3 min-w-0 @2xl/cast:sticky @2xl/cast:top-4 self-start">
        <div className="w-full h-64 @2xl/cast:h-96 rounded-lg bg-muted/50 overflow-hidden border">
          <CharacterFace
            area={area}
            name={name}
            modelId={person.character?.modelId}
            mood={mood}
            intensity={audio.intensity}
          />
        </div>
        {area.files
          .find((f) => f.id === person.character?.modelId)
          ?.title.toLowerCase()
          .endsWith('.vrm') && (
          <div className="flex flex-wrap gap-1">
            {presets.map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                type="button"
                variant={mood === key ? 'secondary' : 'ghost'}
                aria-pressed={mood === key}
                onClick={() => pose(key)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="min-w-0 space-y-4">
        {editor ? (
          <ColleagueEditor
            key={person.id}
            people={area.people}
            edit={editor.edit}
            agents={editor.agents}
            disableSave={editor.busy}
            allowOffline={!!editor.agents && !editor.agents.chats.length}
            onEdit={editor.setEdit}
            onSave={editor.save}
            onCancel={() => {
              if (!editor.busy) {
                editor.setEdit()
              }
            }}
          >
            <StageEditor
              area={area}
              value={value}
              onSpeech={onSpeech}
              onBusy={editor.setBusy}
              onChange={(character) =>
                editor.setEdit({ ...editor.edit, draft: { ...person, character } })
              }
            />
          </ColleagueEditor>
        ) : (
          <>
            <div className="flex min-w-0 items-start gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold text-xl break-words">{name}</h3>
                <span className="text-xs text-muted-foreground">
                  {area.title} · {structuredAgentLabel(person.agent)}
                </span>
              </div>
              <Button variant="outline" size="sm" onClick={edit}>
                <Pencil />
                {t('aibo.cast_edit', 'Edit character')}
              </Button>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm">
              {person.instructions ||
                t('aibo.cast_no_role', 'You can set tone and responsibilities in the editor.')}
            </p>
            <CharacterActions area={area} person={person} />
            <CharacterReply key={row?.token} area={area} person={person} onSpeech={onSpeech} />
          </>
        )}
      </div>
    </div>
  )
}
