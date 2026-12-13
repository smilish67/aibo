import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Copy, Folder, FolderOpen, FolderPlus } from 'lucide-react'
import { toast } from 'sonner'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { FolderReceipt, type Receipt } from './FolderReceipt'
import { folderBatchLimit, folderFileLimit } from '../../../../../shared/aibo/colleague-folder'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import type { AreaFile } from '../files/file-library'
import { IconAction } from '../home/HomeControls'
import {
  availableFiles,
  currentFolder,
  folderTarget,
  runFolderAction,
  selectionSize,
  watchFolder,
  type FolderAction,
  type FolderContext,
  type FolderTarget
} from './folder-actions'

export function ColleagueFolder(context: FolderContext) {
  const t = useTranslate()
  const [target, setTarget] = useState<FolderTarget>()
  const close = useCallback(() => setTarget(undefined), [])
  if (
    typeof window === 'undefined' ||
    isWebClientLocation() ||
    !window.aiboWorkspace?.colleagueFolder
  ) {
    return null
  }
  const title = t('aibo.folder_title', '{{name}}’s work folder', { name: context.person.name })

  function openChanged(open: boolean) {
    if (!open) {
      close()
      return
    }
    const next = folderTarget(context)
    if (next) {
      setTarget(next)
    } else {
      toast.error(t('aibo.folder_local_only', 'Open this area in its local workspace on this PC.'))
    }
  }

  return (
    <Dialog open={!!target} onOpenChange={openChanged}>
      <DialogTrigger asChild>
        <IconAction label={title}>
          <Folder />
        </IconAction>
      </DialogTrigger>
      {target && <FolderDialog target={target} title={title} close={close} />}
    </Dialog>
  )
}

type DialogProps = { target: FolderTarget; title: string; close: () => void }

function FolderDialog({ target, title, close }: DialogProps) {
  const intlLocale = useIntlLocale()
  const t = useTranslate()
  const { area } = target
  const files = useMemo(() => availableFiles(area.files), [area.files])
  const [selected, setSelected] = useState<AreaFile[]>([])
  const { bytes, overLimit } = selectionSize(selected)
  const [folder, setFolder] = useState('')
  const [receipt, setReceipt] = useState<Receipt>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState<'idle' | 'waiting' | 'working'>('idle')
  const busy = status !== 'idle'
  const pending = useRef<AbortController | null>(null)

  useLayoutEffect(() => {
    const stop = watchFolder(target, () => {
      pending.current?.abort()
      close()
    })
    return () => {
      pending.current?.abort()
      stop()
    }
  }, [target, close])

  async function run(action: FolderAction | { path: string }) {
    if (pending.current || !currentFolder(target)) {
      return
    }
    const job = new AbortController()
    pending.current = job
    const live = () => !job.signal.aborted && currentFolder(target)
    setError('')
    setStatus('waiting')
    const timer = window.setTimeout(() => {
      if (live()) {
        setStatus('working')
      }
    }, 200)
    async function execute() {
      if (typeof action !== 'string') {
        await window.api.ui.writeClipboardText(action.path)
        if (live()) {
          toast.success(t('aibo.folder_copied_path', 'Path copied'))
        }
        return
      }
      if (action === 'copy') {
        setReceipt(undefined)
      }
      const result = await runFolderAction(target, action, selected, job.signal)
      if (!live()) {
        return
      }
      if (!result) {
        setError(
          t(
            'aibo.folder_read_failed',
            'Couldn’t read the stored copies. Check the files in this area.'
          )
        )
        return
      }
      setFolder(result.folder)
      if (action === 'copy') {
        setReceipt({ copies: result.copies, missed: selected.length - result.copies.length })
        setSelected([])
      } else {
        if (result.folder !== folder) {
          setReceipt(undefined)
        }
        toast.success(
          action === 'prepare'
            ? t('aibo.folder_ready', 'Work folder ready')
            : t('aibo.folder_opened', 'Work folder opened')
        )
      }
    }
    await execute()
      .catch(() => {
        if (live()) {
          setError(
            typeof action !== 'string'
              ? t(
                  'aibo.folder_clipboard_failed',
                  'Couldn’t copy the path. Select and copy it manually.'
                )
              : action === 'copy'
                ? t(
                    'aibo.folder_copy_failed',
                    'Couldn’t confirm which files were copied. Check the work folder before trying again.'
                  )
                : t(
                    'aibo.folder_failed',
                    'Couldn’t access the work folder. Check permissions and free space on this PC.'
                  )
          )
        }
      })
      .finally(() => {
        window.clearTimeout(timer)
        pending.current = null
        if (!job.signal.aborted) {
          setStatus('idle')
        }
      })
  }

  return (
    <DialogContent size="list" surface="security" scrollable busy={busy}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {t(
            'aibo.folder_description',
            'This is a dedicated folder for this colleague in {{area}}. Originals stay in place. Copying does not automatically send files or paths to chat. You can review and share copy paths separately.',
            { area: area.title }
          )}
        </DialogDescription>
      </DialogHeader>

      <section className="space-y-2">
        <h3 className="text-sm font-medium">{t('aibo.folder_location', 'Location on this PC')}</h3>
        <div className="flex items-start gap-1">
          <code
            dir="ltr"
            className="min-w-0 flex-1 select-text font-mono text-xs leading-5 [overflow-wrap:anywhere]"
          >
            {folder ||
              t('aibo.folder_home', 'Under {{root}} in your home folder', {
                root: 'AiboCompanions'
              })}
          </code>
          {!!receipt?.copies.length && (
            <IconAction
              label={t('aibo.folder_copy_path', 'Copy folder path')}
              disabled={busy}
              onClick={() => void run({ path: folder })}
            >
              <Copy />
            </IconAction>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'aibo.folder_access',
            'Each profile and area has its own folder. Your usual file permissions apply. Files stay here without automatic backups.'
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run('prepare')}
          >
            <FolderPlus />
            {t('aibo.folder_prepare', 'Prepare folder')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run('reveal')}
          >
            <FolderOpen />
            {t('aibo.folder_reveal', 'Open folder')}
          </Button>
        </div>
      </section>

      {receipt && !selected.length && (
        <FolderReceipt
          receipt={receipt}
          busy={busy}
          folder={folder}
          target={target}
          close={close}
          copyPath={(path) => void run({ path })}
        />
      )}

      <fieldset className="min-w-0 space-y-2 border-t pt-3">
        <legend className="float-left w-full text-sm font-medium">
          {t('aibo.folder_files', 'Area files')}
        </legend>
        <p className="clear-both text-xs text-muted-foreground">
          {t(
            'aibo.folder_limits',
            'Select up to {{limit}} stored copies, {{size}} total per batch.',
            {
              limit: folderFileLimit,
              size: formatBytes(folderBatchLimit)
            }
          )}
        </p>
        {files.length > 0 && (
          <ul className="scrollbar-sleek max-h-44 overflow-y-auto rounded-md border p-1">
            {files.map((file, index) => {
              const name = files.some((other) => other !== file && other.title === file.title)
                ? t('aibo.folder_duplicate', '{{name}} · #{{number}} · {{when}}', {
                    name: file.title,
                    number: index + 1,
                    when: new Date(file.addedAt).toLocaleString(intlLocale)
                  })
                : file.title
              const checked = selected.includes(file)
              return (
                <li
                  key={file.id}
                  data-current={checked}
                  className="rounded-md px-2 py-1 hover:bg-accent hover:text-accent-foreground data-[current=true]:bg-accent data-[current=true]:text-accent-foreground"
                >
                  <Label variant="dialog" className="min-h-8 cursor-pointer">
                    <Checkbox
                      aria-label={name}
                      checked={checked}
                      disabled={busy}
                      onCheckedChange={(value) => {
                        if (pending.current) {
                          return
                        }
                        setError('')
                        setSelected((previous) =>
                          value === true
                            ? [...previous, file]
                            : previous.filter((item) => item !== file)
                        )
                      }}
                    />
                    <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</bdi>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatBytes(file.size)}
                    </span>
                  </Label>
                </li>
              )
            })}
          </ul>
        )}
        {!area.files.length && (
          <p className="text-sm">
            {t(
              'aibo.folder_empty',
              'No files yet. Add files in this area or drop them on the colleague in the sidebar.'
            )}
          </p>
        )}
        {files.length < area.files.length && (
          <DialogError>
            {t(
              'aibo.folder_unavailable',
              'Some files have missing or conflicting details. Add them to this area again.'
            )}
          </DialogError>
        )}
        {!!files.length && (
          <p role="status" className="text-xs tabular-nums text-muted-foreground">
            {t('aibo.folder_selection', 'Selected {{count}} · {{size}}', {
              count: selected.length,
              size: formatBytes(bytes)
            })}
          </p>
        )}
        {overLimit && (
          <DialogError>
            {t(
              'aibo.folder_over_limit',
              'Select fewer or smaller files to stay within the batch limits.'
            )}
          </DialogError>
        )}
      </fieldset>

      {error && <DialogError>{error}</DialogError>}

      <DialogFooter
        start={
          status === 'working' && (
            <span role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <LoadingSpinner className="size-4" />
              {t('aibo.folder_working', 'Working…')}
            </span>
          )
        }
      >
        <DialogCancel variant="ghost">{t('aibo.folder_close', 'Close')}</DialogCancel>
        <Button
          type="button"
          size="sm"
          disabled={busy || !selected.length || overLimit}
          onClick={() => void run('copy')}
        >
          {t('aibo.folder_copy', 'Copy selected files')}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
