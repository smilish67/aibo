import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent
} from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

type Props = {
  personName: string
  record?: { title: string; version: number; dates: number[] }
  initial?: { phrase: string; confirmedAt: number }
  startDeleting?: boolean
  disabled: boolean
  onCancel: () => void
  onChange: (phrase: string | null) => void
}

const forbidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u

function displayText(value: string) {
  return value.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, ' ').trim()
}

export function PreferenceDialog({
  personName,
  record,
  initial,
  startDeleting,
  disabled,
  onCancel,
  onChange
}: Props) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const fieldId = useId()
  const hintId = useId()
  const errorId = useId()
  const summaryId = useId()
  const trigger = useRef<HTMLElement | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [step, setStep] = useState<'edit' | 'review' | 'delete'>(
    startDeleting && initial ? 'delete' : 'edit'
  )
  const [draft, setDraft] = useState(initial?.phrase ?? '')
  const [rejected, setRejected] = useState(false)
  const phrase = draft.trim().normalize('NFC')
  const length = Array.from(phrase).length
  const error =
    rejected || forbidden.test(draft)
      ? t(
          'aibo.preference_single_line',
          'Use a single line without control or text direction characters.'
        )
      : length > 60
        ? t('aibo.preference_too_long', 'Shorten the phrase to 60 characters or fewer.')
        : !/(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u.test(phrase)
          ? t('aibo.preference_required', 'Include at least one letter or number.')
          : undefined
  const showError = Boolean(error && (draft || rejected))
  const latest = record?.dates.reduce((last, at) => Math.max(last, at), -Infinity) ?? -Infinity
  const paused = !record || !Number.isFinite(latest)
  const deleting = step === 'delete' && !!initial
  const reviewing = step === 'review' && !paused
  const confirming = reviewing || deleting
  const editing = !paused && !confirming
  const canSave = !disabled && !paused && !error && phrase !== initial?.phrase
  const name = displayText(personName)
  const label = t('aibo.preference_phrase', 'Phrase in the request')
  const stamp = { dateStyle: 'medium', timeStyle: 'short' } as const

  useLayoutEffect(() => {
    const target = step === 'edit' && input.current ? input.current : heading.current
    target?.focus()
  }, [step])

  // A single-line input silently removes newlines before onChange.
  function checkTransfer(event: ClipboardEvent<HTMLInputElement> | DragEvent<HTMLInputElement>) {
    const data = 'clipboardData' in event ? event.clipboardData : event.dataTransfer
    if (forbidden.test(data.getData('text/plain'))) {
      event.preventDefault()
      event.stopPropagation()
      setRejected(true)
    }
  }

  function submit() {
    if (deleting && !disabled) {
      onChange(null)
    } else if (reviewing && canSave) {
      onChange(phrase)
    } else if (editing && canSave) {
      setStep('review')
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        size="form"
        surface="security"
        scrollable
        initialFocus={paused || deleting ? 'cancel' : undefined}
        onOpenAutoFocus={() => {
          const target = document.activeElement
          trigger.current = target instanceof HTMLElement ? target : null
        }}
        onCloseAutoFocus={(event) => {
          const target = trigger.current
          if (target?.isConnected && !target.matches(':disabled')) {
            event.preventDefault()
            target.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle
            ref={heading}
            tabIndex={-1}
            aria-describedby={confirming ? summaryId : undefined}
          >
            {deleting
              ? t('aibo.preference_delete_prompt', 'Delete this suggestion condition?')
              : paused
                ? t('aibo.preference_paused', 'Suggestion condition paused')
                : reviewing
                  ? initial
                    ? t('aibo.preference_change_title', 'Change this suggestion condition?')
                    : t('aibo.preference_review_title', 'Save this suggestion condition?')
                  : initial
                    ? t('aibo.preference_edit', 'Edit suggestion condition')
                    : t('aibo.preference_create', 'Set a suggestion condition')}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {deleting
              ? t(
                  'aibo.preference_delete_scope',
                  'This removes only the condition for {{name}} in this area. The Arcadia record and existing attachments stay unchanged.',
                  { name }
                )
              : paused
                ? t(
                    'aibo.preference_paused_reason',
                    'We can’t verify two direct sends of this version to {{name}} in this area. You can review or delete the saved condition.',
                    { name }
                  )
                : t(
                    'aibo.preference_scope',
                    'This condition applies only to this version when you ask {{name}} in this area.',
                    { name }
                  )}
          </DialogDescription>
        </DialogHeader>
        <div id={summaryId} className="min-w-0 space-y-3 text-sm wrap-anywhere">
          {record && !paused && (
            <div className="space-y-1">
              <p className="font-medium select-text">
                <bdi>
                  {displayText(record.title) || t('aibo.recall_reference', 'Source reference')}
                </bdi>
                {' · '}
                {t('aibo.recall_version', 'Version {{version}}', { version: record.version })}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('aibo.recall_count', 'Sent directly {{total}} times', {
                  total: record.dates.length
                })}
                {' · '}
                {t('aibo.recall_latest', 'Last sent {{date}}', {
                  date: new Date(latest).toLocaleDateString(locale, { dateStyle: 'medium' })
                })}
              </p>
            </div>
          )}
          {initial && (editing || reviewing) && (
            <dl className="space-y-1">
              <dt className="text-xs text-muted-foreground">
                {t('aibo.preference_previous', 'Previous phrase')}
              </dt>
              <dd className="whitespace-pre-wrap select-text">
                <bdi>{displayText(initial.phrase)}</bdi>
              </dd>
            </dl>
          )}
          {editing ? (
            <div className="space-y-2">
              <div className="space-y-1">
                <Label variant="dialog-field" htmlFor={fieldId}>
                  {label}
                </Label>
                <p id={hintId} className="text-xs text-muted-foreground">
                  {t(
                    'aibo.preference_help',
                    'Enter 1–60 characters on one line, including a letter or number. We match the phrase as plain text.'
                  )}
                </p>
              </div>
              <Input
                ref={input}
                id={fieldId}
                dir="auto"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                required
                disabled={disabled}
                value={draft}
                placeholder={t('aibo.preference_example', 'e.g. subtitle review')}
                aria-invalid={showError}
                aria-describedby={showError ? [hintId, errorId].join(' ') : hintId}
                onPaste={checkTransfer}
                onDrop={checkTransfer}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setRejected(false)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    event.stopPropagation()
                    submit()
                  }
                }}
              />
              <p className="text-2xs text-muted-foreground tabular-nums">{length} / 60</p>
              {showError && <DialogError id={errorId}>{error}</DialogError>}
            </div>
          ) : (
            <dl className="space-y-1">
              <dt className="text-xs text-muted-foreground">
                {reviewing && initial ? t('aibo.preference_new', 'New phrase') : label}
              </dt>
              <dd className="whitespace-pre-wrap select-text">
                <bdi>{reviewing ? phrase : displayText(initial?.phrase ?? '')}</bdi>
              </dd>
            </dl>
          )}
          {initial && (
            <p className="text-xs text-muted-foreground">
              {t('aibo.preference_confirmed', 'Last confirmed {{date}}', {
                date: new Date(initial.confirmedAt).toLocaleString(locale, stamp)
              })}
            </p>
          )}
          {deleting && (
            <p>
              {t(
                'aibo.preference_delete_effect',
                'When suggestions are on, this version may be suggested again even if your request omits this phrase.'
              )}
            </p>
          )}
          {!paused && !deleting && (
            <p>
              {t(
                'aibo.preference_notice',
                'Saving applies the condition to your current request, too. Only requests with this phrase can trigger a suggestion for this version. You choose whether to attach it.'
              )}
            </p>
          )}
        </div>
        <DialogFooter
          start={
            (confirming || initial) && (
              <Button
                type="button"
                size="sm"
                variant={confirming ? 'ghost' : 'ghost-muted-destructive'}
                disabled={!confirming && disabled}
                onClick={() => setStep(confirming ? 'edit' : 'delete')}
              >
                {confirming
                  ? t('aibo.preference_back', 'Back')
                  : t('aibo.preference_delete_start', 'Delete condition…')}
              </Button>
            )
          }
        >
          <DialogCancel variant="ghost">{t('aibo.recall_cancel', 'Cancel')}</DialogCancel>
          {(!paused || deleting) && (
            <Button
              key={step}
              type="button"
              size="sm"
              variant={deleting ? 'destructive' : 'default'}
              disabled={deleting ? disabled : !canSave}
              aria-describedby={confirming ? summaryId : undefined}
              onClick={submit}
            >
              {deleting
                ? t('aibo.preference_delete', 'Delete condition')
                : reviewing
                  ? t('aibo.preference_save', 'Save condition')
                  : t('aibo.preference_review', 'Review condition')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
