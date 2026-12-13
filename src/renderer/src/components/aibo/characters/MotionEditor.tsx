import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Play, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { useTranslate } from '@/i18n/use-translate'
import { motionSchema, type Motion, type MotionStep } from './motion'

type Props = {
  value: Motion
  disabled: boolean
  onChange: (next: Motion) => void
  onPlay: () => void
  canPlay: boolean
}

const angle = { min: -15, max: 15, unit: '°' }
const stepNumbers = [1, 2, 3, 4, 5, 6]
const maxSteps = stepNumbers.length

function inRange(n: number | undefined, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max
}

export function MotionEditor({ value, disabled, onChange, onPlay, canPlay }: Props) {
  const t = useTranslate()
  const id = useId()
  const [selected, setSelected] = useState(0)
  const activeButton = useRef<HTMLButtonElement>(null)
  const focusAfterEdit = useRef(false)
  const { name, steps } = value
  const index = Math.min(selected, steps.length - 1)
  const current = steps[index]
  const invalidName = !motionSchema.shape.name.safeParse(name).success
  const stepLabel = t('aibo.motion_editor_step', 'Step')
  const fields = [
    { key: 'nod', label: t('aibo.motion_editor_nod', 'Head nod'), ...angle },
    { key: 'tilt', label: t('aibo.motion_editor_tilt', 'Head tilt'), ...angle },
    { key: 'turn', label: t('aibo.motion_editor_turn', 'Head turn'), ...angle },
    { key: 'smile', label: t('aibo.motion_editor_smile', 'Smile'), min: 0, max: 100, unit: '%' },
    {
      key: 'ms',
      label: t('aibo.motion_editor_ms', 'Time to reach this pose'),
      min: 250,
      max: 1500,
      unit: ' ms'
    }
  ] as const

  useLayoutEffect(() => {
    if (focusAfterEdit.current) {
      focusAfterEdit.current = false
      activeButton.current?.focus()
    }
  }, [steps.length])

  if (
    !current ||
    steps.length > maxSteps ||
    !steps.every((step) => fields.every(({ key, min, max }) => inRange(step[key], min, max)))
  ) {
    return (
      <p role="alert" className="text-xs text-destructive">
        {t('aibo.motion_editor_invalid', 'Use 1–6 steps with whole numbers in the allowed ranges.')}
      </p>
    )
  }

  function resize(next: MotionStep[], active: number) {
    if (disabled || next.length < 1 || next.length > maxSteps) {
      return
    }
    focusAfterEdit.current = true
    setSelected(active)
    onChange({ name, steps: next })
  }

  return (
    <fieldset
      disabled={disabled}
      aria-label={t('aibo.motion_editor_label', 'Motion editor')}
      className="min-w-0 space-y-3"
    >
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={id}>{t('aibo.motion_editor_name', 'Motion name')}</Label>
          <span className="text-xs text-muted-foreground tabular-nums">
            {Array.from(name).length}/40
          </span>
        </div>
        <Input
          id={id}
          density="compact"
          maxLength={80}
          value={name}
          aria-required="true"
          aria-invalid={invalidName}
          aria-describedby={invalidName ? `${id}-error` : undefined}
          onChange={(event) => onChange({ name: event.currentTarget.value, steps })}
        />
        {invalidName && (
          <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
            {t(
              'aibo.motion_editor_name_error',
              'Use 1–40 visible characters. Remove spaces at the start and end.'
            )}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label={t('aibo.motion_editor_select', 'Choose a step to edit')}
          className="flex flex-wrap items-center gap-1"
        >
          <span className="mr-1 text-sm font-medium">{stepLabel}</span>
          {stepNumbers.slice(0, steps.length).map((number, i) => (
            <Button
              key={number}
              ref={i === index ? activeButton : undefined}
              id={`${id}-step-${i}`}
              type="button"
              size="sm"
              className="w-8"
              variant={i === index ? 'secondary' : 'ghost'}
              aria-pressed={i === index}
              aria-label={t('aibo.motion_editor_step_time', 'Step {{step}}, {{duration}} ms', {
                step: number,
                duration: steps[i].ms
              })}
              onClick={() => setSelected(i)}
            >
              <span className="tabular-nums">{number}</span>
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || steps.length >= maxSteps}
            onClick={() =>
              resize([...steps, { ms: 500, nod: 0, tilt: 0, turn: 0, smile: 0 }], steps.length)
            }
          >
            <Plus aria-hidden />
            {t('aibo.motion_editor_add', 'Add step')}
            <span className="tabular-nums">
              {steps.length}/{maxSteps}
            </span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-describedby={`${id}-step-${index}`}
            disabled={disabled || steps.length <= 1}
            onClick={() =>
              resize(
                steps.filter((_, i) => i !== index),
                Math.min(index, steps.length - 2)
              )
            }
          >
            <Trash2 aria-hidden />
            {t('aibo.motion_editor_remove', 'Remove step')}
          </Button>
        </div>
      </div>
      <div
        role="group"
        aria-labelledby={`${id}-step-${index}`}
        className="flex min-w-0 flex-wrap gap-4"
      >
        {fields.map(({ key, label, min, max, unit }) => {
          const display = `${current[key]}${unit}`
          return (
            <div key={key} className="min-w-0 flex-1 basis-36 space-y-2 last:basis-52">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                <span>{label}</span>
                <span className="tabular-nums">{display}</span>
              </div>
              <Slider
                disabled={disabled}
                min={min}
                max={max}
                step={1}
                thumbLabels={[label]}
                thumbValueLabels={[display]}
                value={[current[key]]}
                onValueChange={([next]) => {
                  if (disabled || !inRange(next, min, max)) {
                    return
                  }
                  const updated = steps.map((step, i) =>
                    i === index ? { ...step, [key]: next } : step
                  )
                  onChange({ name, steps: updated })
                }}
              />
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || invalidName || !canPlay}
          aria-describedby={`${id}-play`}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.repeat) {
              event.preventDefault()
            }
          }}
          onClick={() => onPlay()}
        >
          <Play aria-hidden />
          {t('aibo.motion_editor_play', 'Play once')}
        </Button>
        <p id={`${id}-play`} className="min-w-0 flex-1 basis-44 text-xs text-muted-foreground">
          {t(
            'aibo.motion_editor_return',
            'After the last step, your VRM returns to neutral over 0.4 seconds.'
          )}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'aibo.motion_editor_contents',
          'Motion files include only the name, poses and timing. They exclude the character, model and instructions.'
        )}
      </p>
    </fieldset>
  )
}
