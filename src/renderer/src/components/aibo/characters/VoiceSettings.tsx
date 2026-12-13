import { useEffect, useEffectEvent, useId, useLayoutEffect } from 'react'
import { Square, Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { useTranslate } from '@/i18n/use-translate'
import { useLocalVoices, useVoice, type VoiceSettings as Settings } from './voice'

type Props = {
  value: Settings
  onChange: (value: Settings) => void
  sample: string
  onSpeech: (speaking: boolean, intensity: number) => void
}

export default function VoiceSettings({
  value,
  onChange,
  sample,
  onSpeech
}: Props): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { voices, refresh } = useLocalVoices()
  const { speaking, intensity, speak, stop, error } = useVoice()
  const selected = voices.find((voice) => voice.voiceURI === value.uri)
  const report = useEffectEvent(onSpeech)
  useEffect(() => {
    report(speaking, intensity)
  }, [speaking, intensity])
  useLayoutEffect(() => () => report(false, 0), [])
  useLayoutEffect(
    () => stop,
    [stop, sample, value.uri, value.rate, value.pitch, selected?.voiceURI]
  )

  const missing = Boolean(value.uri && !selected)
  const message = !voices.length
    ? t(
        'aibo.voice_lab_unavailable',
        'No local voices found. Install a speech voice in system settings, then refresh.'
      )
    : missing
      ? t('aibo.voice_lab_missing', 'Choose an available local voice on this device.')
      : undefined

  return (
    <div className="min-w-0 space-y-3">
      <div className="space-y-2">
        <Label htmlFor={id}>{t('aibo.voice_lab_local', 'Voice on this device')}</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={selected ? `voice:${selected.voiceURI}` : value.uri ? '' : 'off'}
            onValueChange={(next) => {
              const uri =
                next === 'off' ? '' : voices.find((v) => `voice:${v.voiceURI}` === next)?.voiceURI
              if (uri !== undefined) {
                onChange({ ...value, uri })
              }
            }}
          >
            <SelectTrigger
              id={id}
              aria-invalid={missing}
              aria-describedby={message ? `${id}-help` : undefined}
              size="sm"
              className="min-w-0 flex-1 basis-36"
            >
              <SelectValue placeholder={t('aibo.voice_lab_choose', 'Choose a voice')} />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="off">{t('aibo.voice_lab_off', 'Off')}</SelectItem>
              {voices.map((voice) => (
                <SelectItem key={voice.voiceURI} value={`voice:${voice.voiceURI}`}>
                  <span className="block truncate">
                    {voice.name} · {voice.lang}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="ghost" size="sm" onClick={refresh}>
            {t('aibo.voice_lab_refresh', 'Refresh')}
          </Button>
        </div>
        {message && (
          <p id={`${id}-help`} role="status" className="text-xs text-muted-foreground">
            {message}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-4">
        {(['rate', 'pitch'] as const).map((field) => {
          const label =
            field === 'rate'
              ? t('aibo.voice_lab_rate', 'Speed')
              : t('aibo.voice_lab_pitch', 'Pitch')
          const display = value[field].toFixed(2) + (field === 'rate' ? '×' : '')
          return (
            <div key={field} className="min-w-0 flex-1 basis-32 space-y-2">
              <div className="flex justify-between gap-2 text-xs">
                <span>{label}</span>
                <span className="text-muted-foreground tabular-nums">{display}</span>
              </div>
              <Slider
                min={0.5}
                max={2}
                step={0.05}
                thumbLabels={[label]}
                thumbValueLabels={[display]}
                value={[value[field]]}
                onValueChange={([next]) => onChange({ ...value, [field]: next })}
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
          disabled={!speaking && (!selected || !sample.trim())}
          onClick={speaking ? stop : () => speak(value, sample)}
        >
          {speaking ? <Square aria-hidden /> : <Volume2 aria-hidden />}
          {speaking ? t('aibo.voice_lab_stop', 'Stop') : t('aibo.voice_lab_preview', 'Play sample')}
        </Button>
        {!sample.trim() && (
          <p className="text-xs text-muted-foreground">
            {t('aibo.voice_lab_empty', 'Enter some text to hear it.')}
          </p>
        )}
      </div>
      {error && !message && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
