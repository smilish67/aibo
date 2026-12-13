import { lazy, Suspense, useEffect, useId, useState } from 'react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { formatBytes } from '../../../../../../shared/text/format-bytes'
import type { CharacterPackage } from './format'

const VrmStage = lazy(() => import('../VrmStage'))

type Media = NonNullable<CharacterPackage['media']>

type Props = {
  mode: 'import' | 'export'
  media: Media
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}

function Preview({ blob, extension }: Media) {
  const t = useTranslate()
  const [url, setUrl] = useState<string>()
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const slow = useDeferredPending(status === 'loading')
  const label = t('aibo.exchange_preview', 'Appearance preview')

  useEffect(() => {
    if (extension === 'vrm') {
      return
    }
    try {
      const source = URL.createObjectURL(blob)
      setUrl(source)
      return () => URL.revokeObjectURL(source)
    } catch {
      setStatus('failed')
      return undefined
    }
  }, [blob, extension])

  if (status === 'failed') {
    return (
      <span role="status" className="text-center text-xs text-muted-foreground">
        {t('aibo.exchange_preview_failed', 'Preview unavailable')}
      </span>
    )
  }

  return (
    <>
      {extension === 'vrm' ? (
        <Suspense fallback={null}>
          <VrmStage
            name={label}
            blob={blob}
            mood="idle"
            intensity={0}
            onReady={() => setStatus('ready')}
            onError={() => setStatus('failed')}
          />
        </Suspense>
      ) : (
        url && (
          <img
            src={url}
            alt={label}
            draggable={false}
            className="size-full object-contain"
            onLoad={() => setStatus('ready')}
            onError={() => setStatus('failed')}
          />
        )
      )}
      {status === 'loading' && slow && (
        <span
          role="status"
          className="absolute inset-0 flex items-center justify-center text-muted-foreground"
        >
          <LoadingSpinner className="size-4" />
          <span className="sr-only">{t('aibo.exchange_preview_loading', 'Loading preview…')}</span>
        </span>
      )}
    </>
  )
}

export function ReviewAppearance({ mode, media, checked, disabled, onChange }: Props) {
  const t = useTranslate()
  const id = useId()
  const kind =
    media.extension === 'vrm'
      ? t('aibo.exchange_model', 'VRM model')
      : t('aibo.exchange_image', '{{format}} image', { format: media.extension.toUpperCase() })

  return (
    <div className="flex flex-wrap items-center gap-3 border-t pt-3">
      <div className="relative flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/50">
        <div className={checked ? 'size-full' : 'size-full opacity-50'}>
          <Preview blob={media.blob} extension={media.extension} />
        </div>
      </div>
      <div className="min-w-0 flex-1 basis-48 space-y-1.5">
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={checked}
            disabled={disabled}
            aria-describedby={`${id}-file ${id}-note`}
            onCheckedChange={(next) => onChange(next === true)}
          />
          <Label htmlFor={id} variant="dialog-field">
            {mode === 'import'
              ? t('aibo.exchange_apply', 'Use this appearance for the new colleague')
              : t('aibo.exchange_include', 'Include the original appearance in the export')}
          </Label>
        </div>
        <p id={`${id}-file`} className="text-xs tabular-nums text-muted-foreground">
          {kind} · {formatBytes(media.blob.size)}
        </p>
        <p role="status" className="text-xs font-medium">
          {checked
            ? mode === 'import'
              ? t('aibo.exchange_apply_on', 'The new colleague will use this appearance.')
              : t('aibo.exchange_include_on', 'The original will be included.')
            : t('aibo.exchange_media_off', 'Preview only · appearance excluded')}
        </p>
        <p id={`${id}-note`} className="text-xs text-muted-foreground">
          {mode === 'import'
            ? t(
                'aibo.exchange_copy_note',
                'Applying the appearance copies the original to Files in this area.'
              )
            : t(
                'aibo.exchange_rights',
                'Only include files you have the right to share. The original may contain metadata such as location and creator name.'
              )}
        </p>
      </div>
    </div>
  )
}
