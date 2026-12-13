import { useId, useRef } from 'react'
import { FileUp } from 'lucide-react'
import { toast } from 'sonner'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Button } from '@/components/ui/button'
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
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { useTranslate } from '@/i18n/use-translate'
import type { Area } from '../area-store'
import type { Appearance } from '../colleagues/model'
import { accepts, isModelFile } from './assets'
import type { AppearanceDraft } from './appearance-draft'
import VoiceSettings from './VoiceSettings'

type Props = {
  area: Area
  value: Appearance
  onChange: (next: Appearance) => void
  onSpeech: (speaking: boolean, intensity: number) => void
  draft?: AppearanceDraft
  pending?: 'preview' | 'save'
  error?: string
  onPreview: (file: File) => void
}

export default function StageEditor({
  area,
  value,
  draft,
  pending,
  error,
  onChange,
  onSpeech,
  onPreview
}: Props) {
  const t = useTranslate()
  const id = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const waiting = useDeferredPending(!!pending)
  const list = area.files.filter(isModelFile)
  const missing =
    value.modelId && value.modelId !== draft?.id && !list.some((f) => f.id === value.modelId)
  const add = (files: File[]) => {
    const file = files[0]
    if (pending || !file) {
      return
    }
    if (files.length !== 1) {
      toast.error(t('aibo.cast_single', 'Choose one model or image.'))
      return
    }
    onPreview(file)
  }
  const drop = useOsFileDropOwner(root, {
    kind: 'files',
    canAccept: !pending,
    onFiles: add
  })
  return (
    <fieldset disabled={!!pending} className="min-w-0 space-y-3">
      <div ref={drop} className="space-y-1.5">
        <Label htmlFor={`${id}-model`}>{t('aibo.cast_file', 'Appearance in this area')}</Label>
        <div className="flex items-center gap-2">
          <Select
            value={missing ? 'missing' : (value.modelId ?? 'none')}
            disabled={!!pending}
            onValueChange={(key) => {
              // Radix's native form control emits an empty value while the new option mounts.
              if (
                !pending &&
                (key === 'none' || key === draft?.id || list.some((file) => file.id === key))
              ) {
                onChange({ ...value, modelId: key === 'none' ? undefined : key })
              }
            }}
          >
            <SelectTrigger id={`${id}-model`} size="sm" className="min-w-0 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="none">{t('aibo.cast_none', 'No model')}</SelectItem>
              {missing && (
                <SelectItem value="missing" disabled>
                  {t('aibo.cast_missing', 'File unavailable')}
                </SelectItem>
              )}
              {draft && (
                <SelectItem
                  key={draft.id}
                  value={draft.id}
                  description={t('aibo.cast_preview_only', 'Preview · not saved')}
                >
                  {draft.title}
                </SelectItem>
              )}
              {list.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {f.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <input
            type="file"
            hidden
            accept={accepts}
            aria-label={t('aibo.cast_import', 'Import appearance')}
            ref={fileInput}
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? [])
              e.currentTarget.value = ''
              add(files)
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInput.current?.click()}
          >
            {waiting && pending === 'preview' ? <LoadingSpinner /> : <FileUp />}
            {t('aibo.cast_import', 'Import appearance')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'aibo.cast_copy_hint',
            'Drop a VRM (up to 64 MiB) or a PNG, JPEG, GIF or WebP (up to 12 MiB) here. Only the selected new file is copied to Files when you save the character. Cancel to discard the preview.'
          )}
        </p>
        {waiting && pending && (
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {pending === 'save' ? (
              <>
                <LoadingSpinner />
                {t('aibo.cast_saving', 'Saving character…')}
              </>
            ) : (
              t('aibo.cast_checking_file', 'Checking appearance…')
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-line`}>{t('aibo.cast_line', 'Voice preview line')}</Label>
        <Input
          id={`${id}-line`}
          value={value.line}
          maxLength={250}
          density="compact"
          onChange={(e) => onChange({ ...value, line: e.target.value })}
        />
      </div>
      <VoiceSettings
        value={value.voice}
        sample={value.line}
        onChange={(voice) => onChange({ ...value, voice })}
        onSpeech={onSpeech}
      />
    </fieldset>
  )
}
