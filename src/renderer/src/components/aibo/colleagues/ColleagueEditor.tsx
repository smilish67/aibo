import { SecuritySurface } from '@/components/ui/security-surface'
import { useId, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type { SessionAgents } from '../sessions/session-actions'
import { BrainModelPicker, useBrainModels } from './BrainModelPicker'
import { sameMotion } from '../characters/motion'
import {
  colleagueSchema,
  instructionsLimit,
  nameLimit,
  type Colleague,
  type MissingBrain,
  savedRoster
} from './model'

export type Edit = { original?: Colleague; draft: Colleague }

type Props = {
  children?: ReactNode
  disableSave?: boolean
  allowOffline?: boolean
  edit: Edit
  agents: SessionAgents
  worktreeId?: string
  people: Colleague[]
  reserved?: MissingBrain[]
  onEdit: (edit: Edit) => void
  onSave: (person: Colleague) => void
  onCancel: () => void
}

export function sameProfile(a: Colleague | undefined, b: Colleague): boolean {
  return (
    a?.id === b.id &&
    a.name === b.name &&
    a.instructions === b.instructions &&
    a.agent === b.agent &&
    a.chatModel === b.chatModel &&
    a.character?.modelId === b.character?.modelId &&
    sameMotion(a.character?.motion, b.character?.motion) &&
    !!a.character?.playOnRequest === !!b.character?.playOnRequest &&
    a.character?.line === b.character?.line &&
    a.character?.voice.uri === b.character?.voice.uri &&
    a.character?.voice.rate === b.character?.voice.rate &&
    a.character?.voice.pitch === b.character?.voice.pitch
  )
}

export function ColleagueEditor({
  children,
  disableSave,
  allowOffline,
  edit,
  agents,
  worktreeId,
  people,
  reserved,
  onEdit,
  onSave,
  onCancel
}: Props): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { draft, original } = edit
  const name = draft.name.trim().normalize().toLowerCase()
  const duplicate =
    Boolean(name) &&
    savedRoster({ people, missingBrains: reserved }).some(
      (person) => person.id !== draft.id && person.name.trim().normalize().toLowerCase() === name
    )
  const current = people.find((person) => person.id === draft.id)
  const conflict = original ? !sameProfile(current, original) : Boolean(current)
  const available = agents?.chats.includes(draft.agent) === true
  const allowed = allowOffline || available || draft.agent === original?.agent
  const catalog = useBrainModels(
    draft,
    worktreeId,
    available && !conflict ? agents?.host : undefined
  )
  const unchecked =
    draft.chatModel !== undefined &&
    (draft.agent !== original?.agent || draft.chatModel !== original?.chatModel) &&
    !catalog.models?.has(draft.chatModel)
  const parsed = colleagueSchema.safeParse(draft)
  const canSave =
    !disableSave &&
    !duplicate &&
    !conflict &&
    !unchecked &&
    allowed &&
    parsed.success &&
    !sameProfile(original, parsed.data)

  function patch(changes: Partial<Colleague>): void {
    onEdit({ ...edit, draft: { ...draft, ...changes } })
  }

  return (
    <fieldset className="min-w-0" disabled={disableSave}>
      <form
        className="@container/colleague space-y-3 py-2"
        aria-label={
          original
            ? t('aibo.people_edit_title', 'Edit colleague')
            : t('aibo.people_add', 'Add colleague')
        }
        onSubmit={(event) => {
          event.preventDefault()
          if (canSave && parsed.success) {
            onSave(parsed.data)
          }
        }}
        onKeyDown={(event) => {
          if (
            event.key === 'Escape' &&
            !event.nativeEvent.isComposing &&
            !event.defaultPrevented &&
            event.target instanceof Node &&
            event.currentTarget.contains(event.target)
          ) {
            event.stopPropagation()
            onCancel()
          }
        }}
      >
        <div className="grid min-w-0 gap-3 @md/colleague:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${id}-name`}>{t('aibo.people_name', 'Name')}</Label>
            <Input
              id={`${id}-name`}
              density="compact"
              autoComplete="off"
              autoFocus
              required
              maxLength={nameLimit}
              value={draft.name}
              aria-invalid={duplicate}
              aria-describedby={duplicate ? `${id}-duplicate` : undefined}
              onChange={(e) => patch({ name: e.currentTarget.value })}
            />
            {duplicate && (
              <p id={`${id}-duplicate`} role="alert" className="text-xs text-destructive">
                {t('aibo.people_duplicate', 'Choose a different name for this area.')}
              </p>
            )}
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${id}-brain`}>{t('aibo.people_brain', 'Brain (chat agent)')}</Label>
            <Select
              value={draft.agent}
              disabled={!agents?.chats.length}
              onValueChange={(value) => {
                const agent = agents?.chats.find((entry) => entry === value)
                if (agent && agent !== draft.agent) {
                  patch({ agent, chatModel: undefined })
                }
              }}
            >
              <SelectTrigger
                id={`${id}-brain`}
                size="sm"
                density="compact"
                className="w-full min-w-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SecuritySurface>
                <SelectContent position="popper" align="start">
                  {!available && (
                    <SelectItem value={draft.agent} disabled>
                      {structuredAgentLabel(draft.agent)}
                    </SelectItem>
                  )}
                  {agents?.chats.map((agent) => (
                    <SelectItem key={agent} value={agent}>
                      {structuredAgentLabel(agent)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </SecuritySurface>
            </Select>
            {agents && !available && (
              <p role="status" className="text-xs text-muted-foreground">
                {t(
                  'aibo.people_switch',
                  'This agent is unavailable. Choose another to start a new chat.'
                )}
              </p>
            )}
          </div>
        </div>
        {(worktreeId || unchecked) && (
          <BrainModelPicker
            key={catalog.scope}
            catalog={catalog}
            value={draft.chatModel}
            unchecked={unchecked}
            disabled={disableSave || conflict}
            onChange={(chatModel) => patch({ chatModel })}
          />
        )}
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-role`}>{t('aibo.people_role', 'Role and instructions')}</Label>
          <Textarea
            id={`${id}-role`}
            aria-describedby={`${id}-hint`}
            rows={3}
            maxLength={instructionsLimit}
            value={draft.instructions}
            placeholder={t(
              'aibo.people_example',
              'Compare subtitle revisions and flag lines that change the meaning.'
            )}
            className="resize-y"
            onChange={(e) => patch({ instructions: e.currentTarget.value })}
          />
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {t(
              'aibo.people_privacy',
              'The chat agent receives these instructions. Leave out passwords and API keys.'
            )}
          </p>
        </div>
        {children}
        {conflict && (
          <p role="alert" className="text-xs text-destructive">
            {t(
              'aibo.people_conflict',
              'This profile changed while you were editing. Cancel and check the latest version.'
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            {t('aibo.people_cancel', 'Cancel')}
          </Button>
          <Button type="submit" size="sm" disabled={!canSave}>
            {original
              ? t('aibo.people_save', 'Save changes')
              : t('aibo.people_add', 'Add colleague')}
          </Button>
        </div>
      </form>
    </fieldset>
  )
}
