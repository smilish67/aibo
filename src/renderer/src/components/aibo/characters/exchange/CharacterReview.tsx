import { SecuritySurface } from '@/components/ui/security-surface'
import { useId, useState } from 'react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { instructionsLimit, nameLimit } from '../../colleagues/model'
import type { CharacterDraft, CharacterPackage } from './format'
import { ReviewAppearance } from './ReviewAppearance'

type Props = {
  mode: 'import' | 'export'
  value: CharacterPackage
  brains: TuiAgent[]
  names: string[]
  busy: boolean
  error?: string
  onCancel: () => void
  onConfirm: (reviewed: CharacterPackage, brain?: TuiAgent) => void
}

function nameKey(name: string) {
  return name.trim().normalize().toLowerCase()
}

export function CharacterReview(props: Props): React.JSX.Element {
  const { mode, value, brains, names, busy, error, onCancel, onConfirm } = props
  const t = useTranslate()
  const id = useId()
  const importing = mode === 'import'
  const pending = useDeferredPending(busy)
  const [draft, setDraft] = useState<CharacterDraft>(() => ({ ...value.draft }))
  const [include, setInclude] = useState(false)
  const [choice, setChoice] = useState<TuiAgent>()
  const brain = importing ? brains.find((agent) => agent === choice) : undefined
  const name = nameKey(draft.name)
  const nameError = !name
    ? t('aibo.exchange_name_required', 'Enter a name.')
    : importing && names.some((other) => nameKey(other) === name)
      ? t('aibo.exchange_name_taken', 'A colleague here already has this name. Choose another.')
      : undefined
  const canConfirm = !busy && !nameError && (!importing || !!brain)

  function patch(changes: Partial<CharacterDraft>) {
    setDraft((current) => ({ ...current, ...changes }))
  }

  function confirm() {
    if (!canConfirm) {
      return
    }
    const reviewed: CharacterPackage = { draft: { ...draft, name: draft.name.trim() } }
    if (include && value.media) {
      reviewed.media = value.media
    }
    onConfirm(reviewed, brain)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onCancel()
        }
      }}
    >
      <DialogContent
        size="list"
        density="compact"
        surface="security"
        initialFocus="cancel"
        busy={busy}
        scrollable
        className="flex flex-col"
      >
        <DialogHeader>
          <DialogTitle>
            {importing
              ? t('aibo.exchange_import_title', 'Review imported colleague')
              : t('aibo.exchange_export_title', 'Review colleague for export')}
          </DialogTitle>
          <DialogDescription>
            {importing
              ? t(
                  'aibo.exchange_import_scope',
                  'This file omits the agent, chat model and chat history. New chats use the selected agent’s default model. Adding a colleague won’t start a chat or grant permissions.'
                )
              : t(
                  'aibo.exchange_export_scope',
                  'Edits apply only to this copy. The file excludes the brain, new chat model, device voice, chat history and workspace settings.'
                )}
          </DialogDescription>
        </DialogHeader>
        <div className="scrollbar-sleek -m-1 min-h-24 space-y-3 overflow-y-auto scroll-py-1 p-1">
          <DialogWarning id={`${id}-warning`}>
            {importing
              ? t(
                  'aibo.exchange_import_warning',
                  'The brain may later follow these instructions to run commands or share data. Read them in full and remove anything you don’t trust.'
                )
              : t(
                  'aibo.exchange_export_warning',
                  'The file is unencrypted. Remove passwords, API keys, private paths and location data before saving.'
                )}
          </DialogWarning>
          <div className="space-y-2">
            <Label variant="dialog-field" htmlFor={`${id}-name`}>
              {t('aibo.exchange_name', 'Name')}
            </Label>
            <Input
              id={`${id}-name`}
              density="compact"
              autoComplete="off"
              spellCheck={false}
              required
              disabled={busy}
              maxLength={nameLimit}
              value={draft.name}
              aria-invalid={!!nameError}
              aria-describedby={nameError ? `${id}-name-error` : undefined}
              onChange={(event) => patch({ name: event.currentTarget.value })}
            />
            {nameError && <DialogError id={`${id}-name-error`}>{nameError}</DialogError>}
          </div>
          {importing && (
            <div className="space-y-1.5">
              <Label variant="dialog-field" htmlFor={`${id}-brain`}>
                {t('aibo.exchange_brain', 'Choose a brain')}
              </Label>
              <Select
                required
                value={brain ?? ''}
                disabled={busy || !brains.length}
                onValueChange={(key) => setChoice(brains.find((agent) => agent === key))}
              >
                <SelectTrigger
                  id={`${id}-brain`}
                  size="sm"
                  density="compact"
                  className="w-full min-w-0"
                  aria-required="true"
                  aria-describedby={`${id}-brain-help`}
                >
                  <SelectValue
                    placeholder={
                      brains.length
                        ? t('aibo.exchange_choose_agent', 'Select a chat agent')
                        : t('aibo.exchange_no_agent', 'No chat agents available')
                    }
                  />
                </SelectTrigger>
                <SecuritySurface>
                  <SelectContent position="popper" align="start">
                    {brains.map((agent) => (
                      <SelectItem key={agent} value={agent}>
                        {structuredAgentLabel(agent)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </SecuritySurface>
              </Select>
              {brain ? (
                <p id={`${id}-brain-help`} className="text-xs text-muted-foreground">
                  {t(
                    'aibo.exchange_local_brain',
                    'Selected here · {{agent}}. The file does not include a brain.',
                    { agent: structuredAgentLabel(brain) }
                  )}
                </p>
              ) : (
                <p id={`${id}-brain-help`} role="status" className="text-xs text-muted-foreground">
                  {brains.length
                    ? t('aibo.exchange_required_brain', 'Choose a brain to add this colleague.')
                    : t(
                        'aibo.exchange_brain_help',
                        'Check your chat agents in Settings, then import again.'
                      )}
                </p>
              )}
            </div>
          )}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label variant="dialog-field" htmlFor={`${id}-role`}>
                {t('aibo.exchange_instructions', 'Role and instructions')}
              </Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                {draft.instructions.length} / {instructionsLimit}
              </span>
            </div>
            <Textarea
              id={`${id}-role`}
              aria-describedby={`${id}-warning`}
              rows={4}
              className="block field-sizing-content min-h-24 resize-y"
              spellCheck={false}
              disabled={busy}
              maxLength={instructionsLimit}
              value={draft.instructions}
              onChange={(event) => patch({ instructions: event.currentTarget.value })}
            />
          </div>
          <div className="space-y-2">
            <Label variant="dialog-field" htmlFor={`${id}-line`}>
              {t('aibo.exchange_line', 'Voice sample')}
            </Label>
            <Textarea
              id={`${id}-line`}
              rows={2}
              className="block field-sizing-content resize-y"
              spellCheck={false}
              disabled={busy}
              maxLength={250}
              value={draft.line}
              onChange={(event) => patch({ line: event.currentTarget.value })}
            />
          </div>
          <div className="flex flex-wrap gap-4">
            {(['rate', 'pitch'] as const).map((field) => {
              const label =
                field === 'rate'
                  ? t('aibo.exchange_rate', 'Speed')
                  : t('aibo.exchange_pitch', 'Pitch')
              const display = `${draft[field].toFixed(2)}${field === 'rate' ? '×' : ''}`
              return (
                <div key={field} className="min-w-0 flex-1 basis-32 space-y-2">
                  <div className="flex justify-between gap-2 text-xs">
                    <span>{label}</span>
                    <span className="text-muted-foreground tabular-nums">{display}</span>
                  </div>
                  <Slider
                    disabled={busy}
                    min={0.5}
                    max={2}
                    step={0.05}
                    thumbLabels={[label]}
                    thumbValueLabels={[display]}
                    value={[draft[field]]}
                    onValueChange={([next]) => patch({ [field]: next })}
                  />
                </div>
              )
            })}
          </div>
          {value.media ? (
            <ReviewAppearance
              mode={mode}
              media={value.media}
              checked={include}
              disabled={busy}
              onChange={setInclude}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              {t('aibo.exchange_no_media', 'No appearance file attached.')}
            </p>
          )}
        </div>
        <div className="shrink-0">
          {error && <DialogError>{error}</DialogError>}
          <DialogFooter
            start={
              busy &&
              pending && (
                <span
                  role="status"
                  className="flex items-center gap-2 text-xs text-muted-foreground"
                >
                  <LoadingSpinner className="size-4" />
                  {importing
                    ? t('aibo.exchange_adding', 'Adding colleague…')
                    : t('aibo.exchange_saving', 'Saving file…')}
                </span>
              )
            }
          >
            <DialogCancel variant="ghost">{t('aibo.exchange_cancel', 'Cancel')}</DialogCancel>
            <Button type="button" size="sm" disabled={!canConfirm} onClick={confirm}>
              {importing
                ? t('aibo.exchange_add', 'Add as new colleague')
                : t('aibo.exchange_save', 'Save to file')}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
