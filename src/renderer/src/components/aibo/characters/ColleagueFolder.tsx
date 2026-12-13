import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Copy, Folder, FolderOpen, FolderPlus } from 'lucide-react'
import { toast } from 'sonner'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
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
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import { IconAction } from '../home/HomeControls'
import { FolderFiles } from './FolderFiles'
import { FolderReceipt, type Receipt } from './FolderReceipt'
import { FolderCategoryCounts } from './FolderSorting'
import {
  availableFiles,
  currentFolder,
  folderTarget,
  runFolderAction,
  selectionSize,
  watchFolder,
  type FolderAction,
  type FolderContext,
  type FolderPlan,
  type FolderTarget
} from './folder-actions'

export type FolderSelection = { target: FolderTarget; initial: FolderPlan['selected'] }

type Props = FolderContext & {
  dialog?: FolderSelection
  onChange: (dialog?: FolderSelection) => void
}

export function ColleagueFolder({ dialog, onChange, ...context }: Props) {
  const t = useTranslate()
  const close = useCallback(() => onChange(undefined), [onChange])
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
      onChange({ target: next, initial: [] })
    } else {
      toast.error(t('aibo.folder_local_only', 'Open this area in its local workspace on this PC.'))
    }
  }

  return (
    <Dialog open={!!dialog} onOpenChange={openChanged}>
      <DialogTrigger asChild>
        <IconAction label={title}>
          <Folder />
        </IconAction>
      </DialogTrigger>
      {dialog && <FolderDialog {...dialog} title={title} close={close} />}
    </Dialog>
  )
}

type DialogProps = FolderSelection & { title: string; close: () => void }

function FolderDialog({ target, initial, title, close }: DialogProps) {
  const t = useTranslate()
  const { area } = target
  const summaryId = useId()
  const files = useMemo(() => availableFiles(area.files), [area.files])
  const review = initial.length > 0
  const [plan, setPlan] = useState<FolderPlan>({ selected: initial })
  const { selected, categories } = plan
  const { bytes, overLimit } = selectionSize(selected)
  const [folder, setFolder] = useState('')
  const [receipt, setReceipt] = useState<Receipt>()
  const receiptView = useRef<HTMLDivElement>(null)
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

  useLayoutEffect(() => {
    if (receipt) {
      receiptView.current?.focus()
    }
  }, [receipt])

  function changePlan(next: FolderPlan) {
    if (pending.current) {
      return
    }
    setReceipt(undefined)
    setError('')
    setPlan(next)
  }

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
      const result = await runFolderAction(target, action, plan, job.signal)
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
        setPlan({ selected: [] })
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
    <DialogContent size="list" surface="security" scrollable busy={busy} className="flex flex-col">
      <div className="scrollbar-sleek -m-1 min-h-24 space-y-3 overflow-y-auto scroll-py-1 p-1">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {review
              ? t(
                  'aibo.folder_drop_description',
                  'The files you dropped are saved in {{area}}. Copying them to this folder keeps the originals in place and sends nothing to chat.',
                  { area: area.title }
                )
              : t(
                  'aibo.folder_description',
                  'This is a dedicated folder for this colleague in {{area}}. Originals stay in place. Copying does not automatically send files or paths to chat. You can review and share copy paths separately.',
                  { area: area.title }
                )}
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">
            {t('aibo.folder_location', 'Location on this PC')}
          </h3>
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
            {(!!receipt?.copies.length || (review && !!folder)) && (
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
            {review && !folder && (
              <>
                {t(
                  'aibo.folder_prepare_path',
                  'Choose Prepare folder to see the full path before copying.'
                )}{' '}
              </>
            )}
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
          <div ref={receiptView} tabIndex={-1}>
            <FolderReceipt
              receipt={receipt}
              busy={busy}
              folder={folder}
              target={target}
              close={close}
              copyPath={(path) => void run({ path })}
            />
          </div>
        )}

        <FolderFiles
          target={target}
          files={files}
          initial={initial}
          total={area.files.length}
          plan={plan}
          busy={busy}
          onChange={changePlan}
        />
      </div>

      <div className="shrink-0">
        {!!files.length && (
          <div id={summaryId} role="status" aria-atomic="true" className="space-y-1">
            <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs tabular-nums text-muted-foreground">
              <span>
                {t('aibo.folder_selection', 'Selected {{count}} · {{size}}', {
                  count: selected.length,
                  size: formatBytes(bytes)
                })}
              </span>
              {review && (
                <span className="min-w-0 font-medium text-foreground wrap-anywhere">
                  {t('aibo.folder_destination', 'Copy to {{name}}’s work folder', {
                    name: target.person.name
                  })}
                </span>
              )}
            </p>
            {!!categories?.size && <FolderCategoryCounts categories={categories} />}
          </div>
        )}
        {overLimit && (
          <DialogError>
            {t(
              'aibo.folder_over_limit',
              'Select fewer or smaller files to stay within the batch limits.'
            )}
          </DialogError>
        )}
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
            aria-describedby={files.length ? summaryId : undefined}
            disabled={busy || !selected.length || overLimit}
            onClick={() => void run('copy')}
          >
            {t('aibo.folder_copy', 'Copy selected files')}
          </Button>
        </DialogFooter>
      </div>
    </DialogContent>
  )
}
