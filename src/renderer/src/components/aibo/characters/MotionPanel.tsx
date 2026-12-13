import { useId, useRef, useState } from 'react'
import { ChevronDown, Download, FileUp, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Label } from '@/components/ui/label'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import type { Appearance } from '../colleagues/model'
import { MotionEditor } from './MotionEditor'
import { motionSchema, type Motion } from './motion'
import { motionExtension, readMotion, writeMotion } from './motion-files'
import type { MotionPreview } from './motion-playback'

type Props = {
  value: Appearance
  vrm: boolean
  disabled: boolean
  setBusy: (busy: boolean) => void
  guard: (run: (check: () => void) => Promise<void>) => Promise<void>
  onChange: (next: Appearance) => void
  onPlay: (clip?: MotionPreview) => void
}

export function MotionPanel({ value, vrm, disabled, setBusy, guard, onChange, onPlay }: Props) {
  const t = useTranslate()
  const id = useId()
  const reduced = usePrefersReducedMotion()
  const input = useRef<HTMLInputElement>(null)
  const locked = useRef(false)
  const [incoming, setIncoming] = useState<Motion>()
  const [error, setError] = useState<string>()
  const { motion } = value
  const invalid = motion && !motionSchema.safeParse(motion).success
  const title = t('aibo.motion_edit', 'Edit motion')
  const pick = t('aibo.motion_import', 'Import motion')

  function replace(next?: Motion) {
    setIncoming(undefined)
    setError(undefined)
    onChange({ ...value, motion: next, playOnRequest: undefined })
  }

  function exchange(file?: File) {
    if (disabled || locked.current) {
      return
    }
    locked.current = true
    setBusy(true)
    setError(undefined)
    void guard(async (check) => {
      if (file) {
        const next = await readMotion(file)
        check()
        if (!next) {
          throw new Error('Invalid motion')
        }
        if (motion) {
          setIncoming(next)
        } else {
          replace(next)
        }
      } else if (motion && (await writeMotion(motion, check))) {
        check()
        toast.success(t('aibo.motion_exported', 'Motion file saved.'))
      }
    })
      .catch((cause: unknown) => {
        setError(
          cause instanceof DOMException && cause.name === 'AbortError'
            ? t(
                'aibo.cast_target_changed',
                'The area or editor changed. Check the character and try again.'
              )
            : file
              ? t(
                  'aibo.motion_invalid',
                  'Cannot read this motion file. Check the format and file size.'
                )
              : t('aibo.motion_failed', 'Could not save this motion file.')
        )
      })
      .finally(() => {
        locked.current = false
        setBusy(false)
      })
  }

  return (
    <div className="min-w-0 rounded-lg border">
      <Collapsible
        onOpenChange={(open) => {
          if (!open) {
            setIncoming(undefined)
            onPlay()
          }
        }}
      >
        <CollapsibleTrigger variant="summary" type="button" aria-label={title}>
          <span className="font-medium text-foreground">{title}</span>
          <span className="ml-auto truncate">
            {invalid ? t('aibo.motion_check', 'Check motion name') : motion?.name}
          </span>
          <ChevronDown aria-hidden className="size-4 shrink-0 group-data-[state=open]:rotate-180" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="min-w-0 space-y-3 p-3 pt-1">
            <div className="flex flex-wrap gap-2">
              {!motion && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    replace({
                      name: t('aibo.motion_nod', 'Gentle nod'),
                      steps: [
                        { ms: 420, nod: 11, tilt: 0, turn: 0, smile: 25 },
                        { ms: 500, nod: -2, tilt: 3, turn: 0, smile: 45 }
                      ]
                    })
                  }
                >
                  <Plus aria-hidden />
                  {t('aibo.motion_create', 'Create motion')}
                </Button>
              )}
              <input
                type="file"
                hidden
                ref={input}
                aria-label={pick}
                accept={motionExtension}
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0]
                  e.currentTarget.value = ''
                  if (file) {
                    exchange(file)
                  }
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!!incoming}
                onClick={() => input.current?.click()}
              >
                <FileUp aria-hidden />
                {pick}
              </Button>
              {motion && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={invalid || !!incoming}
                    onClick={() => exchange()}
                  >
                    <Download aria-hidden />
                    {t('aibo.motion_export', 'Export motion')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!!incoming}
                    onClick={() => replace()}
                  >
                    {t('aibo.motion_remove', 'Clear motion')}
                  </Button>
                </>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.motion_help',
                'Use a .aibo-motion.json file up to 8 KiB. Save the character to keep your changes.'
              )}
            </p>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            {incoming && (
              <div className="space-y-2 rounded-md bg-muted p-2">
                <p role="status" className="break-words text-sm">
                  {t(
                    'aibo.motion_replace_help',
                    'Replace this motion with “{{name}}”? Playback on request will be off.',
                    { name: incoming.name }
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setIncoming(undefined)}
                  >
                    {t('aibo.motion_keep', 'Keep existing motion')}
                  </Button>
                  <Button type="button" size="sm" onClick={() => replace(incoming)}>
                    {t('aibo.motion_replace', 'Replace motion')}
                  </Button>
                </div>
              </div>
            )}
            {motion && (
              <>
                <MotionEditor
                  value={motion}
                  disabled={disabled || !!incoming}
                  canPlay={vrm && !reduced}
                  onChange={(next) => onChange({ ...value, motion: next })}
                  onPlay={() => onPlay({ motion, started: performance.now() })}
                />
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={id}
                    disabled={disabled || !!incoming}
                    checked={!!value.playOnRequest}
                    onCheckedChange={(enabled) =>
                      onChange({ ...value, playOnRequest: enabled === true })
                    }
                  />
                  <Label htmlFor={id}>
                    {t('aibo.motion_react', 'Play once when a request arrives')}
                  </Label>
                </div>
                <p className="text-xs text-muted-foreground">
                  {!vrm
                    ? t('aibo.motion_needs_vrm', 'Choose a VRM model to play motions.')
                    : reduced
                      ? t(
                          'aibo.motion_reduced',
                          'Reduce motion is on. Preview and request playback are paused.'
                        )
                      : t(
                          'aibo.motion_pinned',
                          'This plays when the character is visible in the sidebar and receives a new request.'
                        )}
                </p>
              </>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
