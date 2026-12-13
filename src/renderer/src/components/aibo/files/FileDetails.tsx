import { useState } from 'react'
import { Download, ExternalLink, Trash2 } from 'lucide-react'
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
import { formatBytes } from '../../../../../shared/text/format-bytes'
import { exportCopy, openSource } from './file-actions'
import { FilePreview, Pending, useCopy } from './FilePreview'
import { removeCopy, type AreaFile } from './file-library'
import { useTranslate } from '@/i18n/use-translate'

type DetailProps = {
  areaId: string
  worktreeId: string
  file: AreaFile
  local: boolean
  compact: boolean
  disabled: boolean
  onRemove: () => void
}

export async function runFileAction(
  action: () => Promise<void>,
  label: string,
  failure: string | ((cause: unknown) => string),
  setBusy: (value: string) => void,
  setError: (value: string) => void
): Promise<void> {
  setError('')
  setBusy(label)
  try {
    await action()
  } catch (cause) {
    setError(typeof failure === 'string' ? failure : failure(cause))
  } finally {
    setBusy('')
  }
}

export function FileDetails({
  areaId,
  worktreeId,
  file,
  local,
  compact,
  disabled,
  onRemove
}: DetailProps): React.JSX.Element {
  const t = useTranslate()
  const copy = useCopy(areaId, file.id)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const locked = disabled || Boolean(busy)
  const source = local && copy?.sourcePath

  function run(action: () => Promise<void>, label: string, failure: string): Promise<void> {
    return runFileAction(action, label, failure, setBusy, setError)
  }

  async function remove(): Promise<void> {
    await removeCopy(areaId, file.id)
    onRemove()
    setConfirm(false)
  }

  return (
    <div className="min-w-0 space-y-3">
      <div className="space-y-1">
        <h3 className="select-text text-sm font-semibold wrap-anywhere">{file.title}</h3>
        <p className="text-xs text-muted-foreground">
          {formatBytes(file.size)}
          {file.addedAt
            ? t('aibo.added_fd46f7', ' · Added {{value0}}', {
                value0: new Date(file.addedAt).toLocaleString('ko-KR', {
                  dateStyle: 'medium',
                  timeStyle: 'short'
                })
              })
            : ''}
        </p>
      </div>
      {copy === undefined ? (
        <Pending label={t('aibo.loading_copy_73014d', 'Loading copy…')} />
      ) : copy ? (
        <FilePreview file={file} blob={copy.blob} compact={compact} />
      ) : (
        <p role="alert" className="text-xs text-destructive">
          {t(
            'aibo.couldnt_read_the_copy_check_74bb16',
            'Couldn’t read the copy. Check your storage or add the file again.'
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {copy && (
          <Button
            type="button"
            variant="outline"
            size="toolbar"
            disabled={locked}
            onClick={() =>
              void run(
                () => exportCopy(file.title, copy.blob),
                '사본 내보내는 중…',
                '사본을 내보내지 못했습니다. 저장 위치를 확인하세요.'
              )
            }
          >
            <Download className="size-3.5" />
            {t('aibo.export_copy_55cc6f', 'Export copy')}
          </Button>
        )}
        {source && (
          <Button
            type="button"
            variant="ghost-inset"
            size="toolbar"
            disabled={locked}
            onClick={() =>
              void run(
                () => openSource(worktreeId, source),
                '원본 여는 중…',
                '원본을 열지 못했습니다. 원본이 이동되었거나 접근 권한이 없을 수 있습니다.'
              )
            }
          >
            <ExternalLink className="size-3.5" />
            {t('aibo.open_original_in_orca_dd3715', 'Open original in Orca')}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost-muted-destructive"
          size="toolbar"
          disabled={locked}
          onClick={() => {
            setError('')
            setConfirm(true)
          }}
        >
          <Trash2 className="size-3.5" />
          {t('aibo.remove_from_area_36885a', 'Remove from area')}
        </Button>
      </div>
      {!confirm && busy && <Pending label={busy} />}
      {!confirm && error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <Dialog
        open={confirm}
        onOpenChange={(open) => {
          setConfirm(open)
          setError('')
        }}
      >
        <DialogContent size="confirm" surface="security" initialFocus="cancel" busy={Boolean(busy)}>
          <DialogHeader>
            <DialogTitle>
              {t('aibo.remove_this_file_from_the_9b78eb', 'Remove this file from the area?')}
            </DialogTitle>
            <DialogDescription className="wrap-anywhere">
              ‘{file.title}
              {t(
                'aibo.will_be_deleted_from_this_8161db',
                '’ will be deleted from this area. Links to this copy will stop working. The original and any copies you exported or attached will stay intact.'
              )}
            </DialogDescription>
          </DialogHeader>
          {error && <DialogError>{error}</DialogError>}
          {busy && <Pending label={busy} />}
          <DialogFooter>
            <DialogCancel variant="ghost">{t('aibo.cancel_19b2d1', 'Cancel')}</DialogCancel>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={locked}
              onClick={() =>
                void run(remove, '사본 제거 중…', '사본을 제거하지 못했습니다. 다시 시도하세요.')
              }
            >
              {t('aibo.remove_11f2aa', 'Remove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
