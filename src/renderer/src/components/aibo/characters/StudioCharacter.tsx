import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { toast } from 'sonner'
import { ModelNotice } from '../colleagues/ModelNotice'
import { ColleagueEditor, type Edit } from '../colleagues/ColleagueEditor'
import type { useSessionAgents } from '../sessions/session-actions'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openArea } from '../area-navigation'
import { useAreas, type Area } from '../area-store'
import type { Appearance, Colleague } from '../colleagues/model'
import { releaseDetachedCopy } from '../files/appearance-copies'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { CharacterFace, type Mood } from './CharacterFace'
import { CharacterActions } from './CharacterActions'
import { ExternalBrain } from './ExternalBrain'
import { CharacterReply, useActivity } from './CharacterReply'
import StageEditor from './StageEditor'
import { MotionPanel } from './MotionPanel'
import type { MotionPreview } from './motion-playback'
import {
  AreaWritePending,
  inStudio,
  previewAppearance,
  sameAppearance,
  saveAppearance,
  type AppearanceDraft
} from './appearance-draft'
import { defaultVoice } from './voice'

type Editor = {
  edit: Edit
  agents: ReturnType<typeof useSessionAgents>
  busy: boolean
  setBusy: (next: boolean) => void
  setEdit: (next?: Edit) => void
  save: (person: Colleague) => void
}
export function StudioCharacter({
  worktreeId,
  area,
  person,
  editor,
  edit
}: {
  worktreeId: string
  area: Area
  person: Colleague
  editor?: Editor
  edit: () => void
}) {
  const t = useTranslate()
  const profileId = useAreas((s) => s.profileId)
  const [draft, setDraft] = useState<AppearanceDraft>()
  const [clip, setClip] = useState<MotionPreview>()
  const [motionBusy, setMotionBusy] = useState(false)
  const [pending, setPending] = useState<'preview' | 'save'>()
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const active = useRef(editor?.edit)
  useLayoutEffect(() => {
    active.current = editor?.edit
    return () => {
      active.current = undefined
    }
  }, [editor?.edit])
  const [expression, pose] = useState<Mood>('idle')
  const [audio, animate] = useState({ speaking: false, intensity: 0 })
  const onSpeech = useCallback(
    (speaking: boolean, intensity: number) => animate({ speaking, intensity }),
    []
  )
  const { row, status } = useActivity(area, person)
  const value: Appearance = person.character ?? {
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
  const modelId = person.character?.modelId
  const preview = draft && draft.id === modelId ? draft.media : undefined
  const vrm = preview
    ? preview.kind === 'vrm'
    : area.files
        .find((file) => file.id === modelId)
        ?.title.toLowerCase()
        .endsWith('.vrm')

  function change(character: Appearance) {
    if (editor) {
      setError(undefined)
      setClip(undefined)
      editor.setEdit({ ...editor.edit, draft: { ...person, character } })
    }
  }

  function run(input: File | Colleague) {
    if (!editor || editor.busy || motionBusy || lock.current || !profileId) {
      return
    }
    const previewing = input instanceof File
    setClip(undefined)
    lock.current = true
    setPending(previewing ? 'preview' : 'save')
    setError(undefined)
    const isEditing = () => active.current === editor.edit
    void inStudio(area, profileId, isEditing, async (check) => {
      if (previewing) {
        const next = await previewAppearance(input)
        check()
        const original = editor.edit.original?.character?.modelId
        const reuse = original && (await sameAppearance(area, original, next).catch(() => false))
        check()
        setDraft(reuse ? undefined : next)
        editor.setEdit({
          ...editor.edit,
          draft: { ...person, character: { ...value, modelId: reuse ? original : next.id } }
        })
        return
      }
      const copy = await saveAppearance(area, input, draft, !!editor.edit.original, check)
      if (!copy) {
        check()
        editor.save(input)
        return
      }
      void releaseDetachedCopy(profileId, area.id, copy, 'add').catch(() => {
        toast.error(t('aibo.cast_cleanup_failed', 'Could not remove the unused appearance copy.'))
      })
      if (isEditing()) {
        editor.setEdit()
        if (!editor.edit.original) {
          openArea(area.id, 'characters', input.id)
        }
      }
    })
      .catch((cause: unknown) => {
        if (!isEditing()) {
          return
        }
        setError(
          cause instanceof AreaWritePending
            ? t(
                'aibo.cast_recover_first',
                'Resolve the pending area changes before saving this character.'
              )
            : cause instanceof DOMException && cause.name === 'AbortError'
              ? t(
                  'aibo.cast_target_changed',
                  'The area or editor changed. Check the character and try again.'
                )
              : previewing
                ? t(
                    'aibo.cast_import_error',
                    'Cannot open this file. Choose a self-contained VRM or a supported image.'
                  )
                : t(
                    'aibo.cast_save_failed',
                    'Could not save this character. Check the selected file and available storage, then try again.'
                  )
        )
      })
      .finally(() => {
        lock.current = false
        setPending(undefined)
      })
  }
  return (
    <div className="grid min-w-0 gap-5 @2xl/cast:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="space-y-3 min-w-0 @2xl/cast:sticky @2xl/cast:top-4 self-start">
        <div className="w-full h-64 @2xl/cast:h-96 rounded-lg bg-muted/50 overflow-hidden border">
          <CharacterFace
            area={area}
            name={name}
            modelId={modelId}
            preview={preview}
            previewMotion={editor && value.motion === clip?.motion ? clip : undefined}
            mood={mood}
            intensity={audio.intensity}
          />
        </div>
        {vrm && (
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
            worktreeId={worktreeId}
            key={person.id}
            people={area.people}
            reserved={area.missingBrains}
            edit={editor.edit}
            agents={editor.agents}
            disableSave={editor.busy || !!pending || motionBusy}
            allowOffline={!!editor.agents && !editor.agents.chats.length}
            onEdit={editor.setEdit}
            onSave={run}
            onCancel={() => {
              if (!editor.busy && !lock.current) {
                editor.setEdit()
              }
            }}
          >
            <StageEditor
              area={area}
              value={value}
              onSpeech={onSpeech}
              draft={draft}
              pending={pending}
              error={error}
              onPreview={run}
              onChange={change}
            />
            {profileId && (vrm || value.motion) && (
              <MotionPanel
                value={value}
                vrm={!!vrm}
                disabled={editor.busy || !!pending || motionBusy}
                setBusy={setMotionBusy}
                guard={(run) =>
                  inStudio(area, profileId, () => active.current === editor.edit, run)
                }
                onChange={change}
                onPlay={setClip}
              />
            )}
          </ColleagueEditor>
        ) : (
          <>
            <div className="flex min-w-0 items-start gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold text-xl break-words">{name}</h3>
                <span className="text-xs text-muted-foreground">
                  {area.title} · {structuredAgentLabel(person.agent)}
                  {person.chatModel && <ModelNotice model={person.chatModel} fresh />}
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
            {profileId && window.aiboWorkspace?.askBrain && (
              <ExternalBrain
                key={JSON.stringify([
                  profileId,
                  area.id,
                  person.id,
                  person.name,
                  person.instructions
                ])}
                area={area}
                person={person}
                profileId={profileId}
                worktreeId={worktreeId}
              />
            )}
            <CharacterReply key={row?.token} area={area} person={person} onSpeech={onSpeech} />
          </>
        )}
      </div>
    </div>
  )
}
