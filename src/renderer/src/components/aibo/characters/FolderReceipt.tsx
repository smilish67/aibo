import { joinPath } from '@/lib/path'
import { DialogError } from '@/components/ui/dialog-parts'
import { IconAction } from '../home/HomeControls'
import { Copy, MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { destinationKey } from '../guide/GuidePeople'
import { addressGuide } from '../guide/entry'
import { folderRequest } from '../guide/folder-request'
import { currentFolder, type FolderTarget } from './folder-actions'

export type Receipt = { copies: string[]; missed: number }
type Props = {
  target: FolderTarget
  folder: string
  receipt: Receipt
  close: () => void
  busy: boolean
  copyPath: (path: string) => void
}

export function FolderReceipt({ target, folder, receipt, close, busy, copyPath }: Props) {
  const t = useTranslate()
  function ask() {
    const request = folderRequest(target, { folder, copies: receipt.copies })
    if (!request || !currentFolder(target)) {
      toast.error(
        t('aibo.copies_changed', 'Check the local workspace, colleague and copied files again.')
      )
      return
    }
    if (!addressGuide(target.profileId, destinationKey(target.area, target.person), request)) {
      toast.error(t('aibo.guide_queue_full', 'Review your pending requests before adding another.'))
      return
    }
    close()
  }
  return (
    <section className="space-y-1 border-t pt-2">
      <p className="text-sm font-medium" role="status">
        {t('aibo.folder_success', 'Copied {{count}} of {{total}}', {
          count: receipt.copies.length,
          total: receipt.copies.length + receipt.missed
        })}
      </p>
      {!!receipt.missed && (
        <DialogError>
          {t(
            'aibo.folder_partial',
            '{{count}} could not be copied. Check the work folder before retrying those files.',
            { count: receipt.missed }
          )}
        </DialogError>
      )}
      {!!receipt.copies.length && (
        <ul className="scrollbar-sleek max-h-32 overflow-y-auto">
          {receipt.copies.map((path) => (
            <li key={path} className="flex items-center gap-1">
              <code
                dir="ltr"
                className="min-w-0 flex-1 select-text font-mono text-xs [overflow-wrap:anywhere]"
              >
                {path}
              </code>
              <IconAction
                label={t('aibo.folder_copy_file_path', 'Copy full path for {{file}}', {
                  file: path
                })}
                variant="ghost-muted-inset"
                disabled={busy}
                onClick={() => copyPath(joinPath(folder, path))}
              >
                <Copy />
              </IconAction>
            </li>
          ))}
        </ul>
      )}
      {receipt.copies.length > 0 && !receipt.missed && (
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={ask}>
          <MessagesSquare />
          {t('aibo.copies_ask', 'Ask about these copies')}
        </Button>
      )}
    </section>
  )
}
