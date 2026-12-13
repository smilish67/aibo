import { useLayoutEffect, useRef, useState } from 'react'
import { FileUp, MessagesSquare, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FileList } from './FileList'
import { cn } from '@/lib/class-names'
import { hasOsFileDragTypes } from '@/lib/files/drop/os-file-drop-cancellation-guard'
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { useAppStore } from '@/store'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import { IconAction } from '../home/HomeControls'
import { FileDetails, runFileAction } from './FileDetails'
import { AudioComparison, Pending } from './FilePreview'
import { attachCopies, attachmentLimit, filePrompt, localRoot } from './file-actions'
import { toast } from 'sonner'
import { updateArea, type Area } from '../area-store'
import { addAreaFiles } from './add-area-files'
import type { AreaFile } from './file-library'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

type AreaFilesProps = {
  area: Area
  worktreeId: string
  onRequest: (prompt: string) => void
  compact: boolean
  focusId?: string
}

export function AreaFiles(props: AreaFilesProps): React.JSX.Element {
  return <FileLibrary key={props.area.id} {...props} />
}

function FileLibrary(props: AreaFilesProps): React.JSX.Element {
  const t = useTranslate()
  const suffixSpace = useIntlLocale().startsWith('ko') ? '' : ' '
  const { area, worktreeId, compact, focusId, onRequest } = props
  const { id: areaId, files } = area
  const local = useAppStore((state) => Boolean(localRoot(state, worktreeId)))
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLElement>(null)
  const [hover, setHover] = useState(false)
  const [query, setQuery] = useState('')
  const [opened, setOpened] = useState(focusId)
  const [checked, setChecked] = useState<string[]>([])
  const [includeCopies, setIncludeCopies] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const locked = Boolean(busy)
  const active = opened ? files.find((file) => file.id === opened) : compact ? undefined : files[0]
  const selected = checked.flatMap((id) => files.find((file) => file.id === id) ?? [])
  const compare = selected.length === 2 && selected.every((file) => file.kind === 'audio')
  const references = selected.length ? selected : active ? [active] : []
  const overLimit = references.some((file) => file.size > attachmentLimit)
  const canAttach = local && !overLimit
  const attach = includeCopies && canAttach

  useLayoutEffect(() => {
    if (focusId) {
      setOpened(focusId)
      setQuery('')
      setChecked([])
    }
  }, [focusId])

  async function add(items: File[]): Promise<void> {
    setHover(false)
    if (!items.length || locked) {
      return
    }
    await runFileAction(
      async () => {
        const added = await addAreaFiles(area, items, () => {
          toast.error(t('aibo.file_cleanup_failed', 'Could not remove an unused file copy.'))
        })
        if (!added.length) {
          throw new Error(
            t('aibo.file_add_changed', 'The area changed. Check your files before trying again.')
          )
        }
        setOpened(added[0].id)
        setQuery('')
        setChecked([])
      },
      `파일 ${items.length}개 복사 중…`,
      (cause) =>
        cause instanceof Error
          ? cause.message
          : t('aibo.couldnt_copy_the_files_44561c', 'Couldn’t copy the files.'),
      setBusy,
      setError
    )
  }

  function remove(id: string): void {
    updateArea(areaId, (current) => ({ files: current.files.filter((file) => file.id !== id) }))
    setChecked((ids) => ids.filter((value) => value !== id))
    setOpened(undefined)
    setError('')
  }

  function draft(): Promise<void> {
    return runFileAction(
      async () => {
        const paths = attach
          ? await attachCopies(areaId, worktreeId, references, (count) =>
              setBusy(`사본 첨부 중… ${count}/${references.length}`)
            )
          : []
        if (root.current) {
          onRequest(filePrompt(references, paths))
        }
      },
      '초안 준비 중…',
      '첨부를 완료하지 못했습니다. 작업 공간을 확인하거나 사본 첨부를 해제하고 다시 시도하세요.',
      setBusy,
      setError
    )
  }

  const drop = useOsFileDropOwner(root, {
    kind: 'files',
    canAccept: !locked,
    onFiles: (items) => void add(items)
  })
  function select(file: AreaFile, value: boolean): void {
    setChecked((ids) => (value ? [...ids, file.id] : ids.filter((id) => id !== file.id)))
    if (value) {
      setOpened(file.id)
    }
    setError('')
  }

  return (
    <section
      ref={drop}
      aria-label={t('aibo.area_files_649e02', 'Area files')}
      className={cn(
        '@container/files relative min-w-0',
        !compact && 'scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-4'
      )}
      onDragEnter={(event) => {
        if (!locked && hasOsFileDragTypes(event.dataTransfer.types)) {
          setHover(true)
        }
      }}
      onDragLeave={(event) => {
        const next = event.relatedTarget
        if (!(next instanceof Node && event.currentTarget.contains(next))) {
          setHover(false)
        }
      }}
    >
      <input
        type="file"
        ref={input}
        multiple
        hidden
        aria-label={t('aibo.choose_files_a3d682', 'Choose files')}
        disabled={locked}
        onChange={(event) => {
          const picked = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void add(picked)
        }}
      />
      {busy && <Pending label={busy} />}
      {error && (
        <p role="alert" className="mb-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {focusId && opened === focusId && !files.some((file) => file.id === focusId) && (
        <p role="status" className="mb-2 text-xs text-muted-foreground">
          {t('aibo.no_files_are_linked_to_975d93', 'No files are linked to this area.')}
        </p>
      )}
      {!files.length ? (
        <div
          className={cn(
            'flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-3 text-center',
            compact ? 'py-5' : 'min-h-64 py-10'
          )}
        >
          <FileUp className="size-7 text-muted-foreground" />
          <p className="text-sm font-medium">
            {t('aibo.drop_files_here_a29ce3', 'Drop files here')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              'aibo.a_copy_stays_on_this_66c3ea',
              'A copy stays on this device. The original stays where it is.'
            )}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() => input.current?.click()}
          >
            {t('aibo.choose_files_a3d682', 'Choose files')}
          </Button>
        </div>
      ) : (
        <div
          className={cn(
            'grid min-w-0 grid-cols-1 gap-3',
            !compact && '@2xl/files:grid-cols-[minmax(15rem,32%)_minmax(0,1fr)] @2xl/files:gap-6'
          )}
        >
          <div className="min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium">
                {t('aibo.files_68b8ee', 'Files')} ({files.length})
              </span>
              <Button
                type="button"
                variant="outline"
                size="toolbar"
                disabled={locked}
                onClick={() => input.current?.click()}
              >
                <FileUp className="size-3.5" />
                {t('aibo.add_files_c9e0af', 'Add files')}
              </Button>
            </div>
            <FileList
              files={files}
              active={active}
              compact={compact}
              checked={checked}
              compare={compare}
              locked={locked}
              query={query}
              onQuery={setQuery}
              onSelect={select}
              onOpen={(id) => {
                setOpened(id)
                if (compare) {
                  setChecked([])
                }
              }}
            />
            {references.length > 0 && (
              <div className="space-y-2 border-t pt-3">
                {selected.length > 0 && (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span>
                      {selected.length}
                      {suffixSpace}
                      {t('aibo.selected_98c6ee', 'selected')}
                    </span>
                    <Button
                      type="button"
                      variant="ghost-muted-inset"
                      disabled={locked}
                      size="xs"
                      onClick={() => setChecked([])}
                    >
                      {t('aibo.clear_selection_bf3e2a', 'Clear selection')}
                    </Button>
                  </div>
                )}
                {canAttach ? (
                  <label className="flex items-start gap-2 text-xs">
                    <Checkbox
                      checked={includeCopies}
                      disabled={locked}
                      onCheckedChange={(value) => {
                        setIncludeCopies(value === true)
                        setError('')
                      }}
                    />
                    <span>
                      {t('aibo.attach_copies_32b6a7', 'Attach copies')}
                      {attach && (
                        <span className="mt-1 block text-muted-foreground">
                          {t('aibo.copies_are_saved_in_a208e1', 'Copies are saved in')}{' '}
                          <span className="font-mono">
                            {t('aibo.orcadrops_6d29e5', '.orca/drops')}
                          </span>
                          {suffixSpace}
                          {t('aibo.in_your_workspace_06a2f4', 'in your workspace.')}
                        </span>
                      )}
                    </span>
                  </label>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {overLimit
                      ? t(
                          'aibo.each_attachment_can_be_up_2b8868',
                          'Each attachment can be up to {{value0}}.',
                          { value0: formatBytes(attachmentLimit) }
                        )
                      : t(
                          'aibo.you_can_attach_copies_in_9e3329',
                          'You can attach copies in local workspaces.'
                        )}{' '}
                    {t(
                      'aibo.the_draft_will_include_only_0ef3b5',
                      'The draft will include only the file list.'
                    )}
                  </p>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="toolbar"
                  className="w-full"
                  disabled={locked}
                  onClick={() => void draft()}
                >
                  <MessagesSquare className="size-3.5" />
                  {attach
                    ? t('aibo.draft_a_request_2916ec', 'Draft a request · {{value0}}', {
                        value0: references.length
                      })
                    : t('aibo.draft_from_file_list_a076af', 'Draft from file list')}
                </Button>
              </div>
            )}
          </div>
          {(active || compare) && (
            <div
              className={cn(
                'min-w-0 space-y-3 border-t pt-3',
                !compact && '@2xl/files:border-t-0 @2xl/files:pt-0'
              )}
            >
              {(compare || compact) && (
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold">
                    {compare
                      ? t('aibo.compare_audio_eca108', 'Compare audio')
                      : t('aibo.preview_2f1c9d', 'Preview')}
                  </h3>
                  <IconAction
                    label={
                      compare
                        ? t('aibo.close_comparison_7172d5', 'Close comparison')
                        : t('aibo.close_preview_ab5bb6', 'Close preview')
                    }
                    size="icon-xs"
                    disabled={locked}
                    onClick={() => {
                      setChecked([])
                      if (compact) {
                        setOpened(undefined)
                      }
                    }}
                  >
                    <X />
                  </IconAction>
                </div>
              )}
              {compare ? (
                <AudioComparison key={checked.join('/')} areaId={areaId} files={selected} />
              ) : (
                active && (
                  <FileDetails
                    key={active.id}
                    areaId={areaId}
                    worktreeId={worktreeId}
                    file={active}
                    compact={compact}
                    local={local}
                    disabled={locked}
                    onRemove={() => remove(active.id)}
                  />
                )
              )}
            </div>
          )}
        </div>
      )}
      {hover && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-ring bg-background/95 p-3 text-sm">
          <FileUp className="size-4" />
          {t('aibo.add_a_copy_to_this_3369db', 'Add a copy to this area')}
        </div>
      )}
    </section>
  )
}
