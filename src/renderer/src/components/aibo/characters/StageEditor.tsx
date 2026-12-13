import { useId, useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { toast } from 'sonner'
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
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { useTranslate } from '@/i18n/use-translate'
import { updateArea, useAreas, type Area } from '../area-store'
import { importAreaFiles } from '../files'
import { removeCopy } from '../files/file-library'
import type { Appearance } from '../colleagues/model'
import { accepts, inspectMedia, isModelFile } from './assets'
import VoiceSettings from './VoiceSettings'

type Props = {
  area: Area
  value: Appearance
  onChange: (next: Appearance) => void
  onSpeech: (speaking: boolean, intensity: number) => void
  onBusy: (busy: boolean) => void
}

export default function StageEditor({ area, value, onChange, onSpeech, onBusy }: Props) {
  const t = useTranslate()
  const id = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const lock = useRef(false)
  const [pending, setPending] = useState(false)
  const profile = useAreas((s) => s.profileId)
  const list = area.files.filter(isModelFile)
  const selected = list.find((row) => row.id === value.modelId)
  const add = (files: File[]) => {
    const file = files[0]
    const owner = root.current
    if (!owner || lock.current || !file) {
      return
    }
    if (files.length !== 1) {
      toast.error(t('aibo.cast_single', 'Choose one model or image.'))
      return
    }
    lock.current = true
    setPending(true)
    onBusy(true)
    const copyFile = async () => {
      const { blob } = await inspectMedia(file, file.name)
      if (!owner.isConnected) {
        return
      }
      const [copy] = await importAreaFiles(area.id, [
        new File([blob], file.name, { type: blob.type })
      ])
      const state = useAreas.getState()
      const current = state.areas.find((a) => a.id === area.id)
      if (
        !current ||
        current.archived ||
        state.profileId !== profile ||
        current.binding !== area.binding ||
        !owner.isConnected
      ) {
        await removeCopy(area.id, copy.id)
        return
      }
      updateArea(area.id, { files: [copy, ...current.files] })
      onChange({ ...value, modelId: copy.id })
    }
    void copyFile()
      .catch(() => {
        toast.error(
          t(
            'aibo.cast_import_error',
            'Could not copy this model. Use a self-contained VRM or a supported image and check storage space.'
          )
        )
      })
      .finally(() => {
        lock.current = false
        setPending(false)
        onBusy(false)
      })
  }
  const drop = useOsFileDropOwner(root, {
    kind: 'files',
    onFiles: (files) => {
      add(files)
    }
  })
  return (
    <fieldset disabled={pending} className="min-w-0 space-y-3">
      <div ref={drop} className="space-y-1.5">
        <Label htmlFor={`${id}-model`}>{t('aibo.cast_file', 'Appearance in this area')}</Label>
        <div className="flex items-center gap-2">
          <Select
            value={selected?.id ?? 'none'}
            disabled={pending}
            onValueChange={(key) => {
              // Radix's native form control emits an empty value while the new option mounts.
              if (key === 'none' || list.some((file) => file.id === key)) {
                onChange({ ...value, modelId: key === 'none' ? undefined : key })
              }
            }}
          >
            <SelectTrigger id={`${id}-model`} size="sm" className="min-w-0 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="none">{t('aibo.cast_none', 'No model')}</SelectItem>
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
            <FileUp />
            {pending ? t('aibo.cast_copying', 'Copying…') : t('aibo.cast_import', 'Import')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'aibo.cast_copy_hint',
            'Drop one VRM (64 MiB), PNG, JPEG, GIF or WebP (12 MiB) here. A copy stays in Files even if you cancel editing.'
          )}
        </p>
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
