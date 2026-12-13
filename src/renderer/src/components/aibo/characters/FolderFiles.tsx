import { useMemo } from 'react'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogError } from '@/components/ui/dialog-parts'
import { Label } from '@/components/ui/label'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { folderBatchLimit, folderFileLimit } from '../../../../../shared/aibo/colleague-folder'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import type { AreaFile } from '../files/file-library'
import { FolderRules, useFolderRules } from './FolderRules'
import { planFolderFiles, type FolderPlan, type FolderTarget } from './folder-actions'
import { FolderSorting, useCategoryNames } from './FolderSorting'

type Props = {
  target: FolderTarget
  files: AreaFile[]
  initial: AreaFile[]
  total: number
  plan: FolderPlan
  busy: boolean
  onChange: (plan: FolderPlan) => void
}

export function FolderFiles({ target, files, initial, total, plan, busy, onChange }: Props) {
  const rules = useFolderRules(target)
  const categoryNames = useCategoryNames()
  const intlLocale = useIntlLocale()
  const t = useTranslate()
  const { selected, categories } = plan
  const dropped = useMemo(() => new Set(initial), [initial])
  const droppedLabel = t('aibo.folder_dropped', 'Just dropped')
  const names = useMemo(() => {
    const counts = new Map<string, number>()
    for (const file of files) {
      counts.set(file.title, (counts.get(file.title) ?? 0) + 1)
    }
    return new Map(
      files.map((file, index) => [
        file,
        counts.get(file.title) === 1
          ? file.title
          : t('aibo.folder_duplicate', '{{name}} · #{{number}} · {{when}}', {
              name: file.title,
              number: index + 1,
              when: new Date(file.addedAt).toLocaleString(intlLocale)
            })
      ])
    )
  }, [files, intlLocale, t])
  const fileName = (file: AreaFile) => names.get(file) ?? file.title

  return (
    <fieldset className="min-w-0 space-y-2 border-t pt-3">
      <legend className="float-left w-full text-sm font-medium">
        {t('aibo.folder_files', 'Area files')}
      </legend>
      <p className="clear-both text-xs text-muted-foreground wrap-anywhere">
        {dropped.size
          ? t(
              'aibo.folder_drop_limits',
              'Select files to copy to {{name}}’s work folder. Up to {{limit}} files, {{size}} total.',
              {
                name: target.person.name,
                limit: folderFileLimit,
                size: formatBytes(folderBatchLimit)
              }
            )
          : t(
              'aibo.folder_limits',
              'Select up to {{limit}} stored copies, {{size}} total per batch.',
              {
                limit: folderFileLimit,
                size: formatBytes(folderBatchLimit)
              }
            )}
      </p>
      {files.length > 0 && (
        <ul className="scrollbar-sleek max-h-44 scroll-py-1 overflow-y-auto rounded-md border p-1">
          {files.map((file) => {
            const name = fileName(file)
            const checked = selected.includes(file)
            const recent = dropped.has(file)
            return (
              <li
                key={file.id}
                data-current={checked}
                className="rounded-md px-2 py-1 hover:bg-accent hover:text-accent-foreground data-[current=true]:bg-accent data-[current=true]:text-accent-foreground"
              >
                <Label variant="dialog" className="min-h-8 cursor-pointer items-start">
                  <Checkbox
                    className="mt-0.5"
                    aria-label={name}
                    aria-description={recent ? droppedLabel : undefined}
                    checked={checked}
                    disabled={busy}
                    onCheckedChange={(value) => {
                      const next =
                        value === true
                          ? [...selected, file]
                          : selected.filter((item) => item !== file)
                      onChange(planFolderFiles(next, !!categories, rules, categories))
                    }}
                  />
                  <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</bdi>
                  {recent && <Badge variant="compactOutline">{droppedLabel}</Badge>}
                  <span className="mt-0.5 shrink-0 text-xs tabular-nums text-muted-foreground">
                    {formatBytes(file.size)}
                  </span>
                </Label>
              </li>
            )
          })}
        </ul>
      )}
      {!total && (
        <p className="text-sm">
          {t(
            'aibo.folder_empty',
            'No files yet. Add files in this area or drop them on the colleague in the sidebar.'
          )}
        </p>
      )}
      {files.length < total && (
        <DialogError>
          {t(
            'aibo.folder_unavailable',
            'Some files have missing or conflicting details. Add them to this area again.'
          )}
        </DialogError>
      )}
      {!!files.length && (
        <FolderSorting
          rules={rules}
          plan={plan}
          busy={busy}
          fileName={fileName}
          onChange={onChange}
        />
      )}
      <FolderRules
        plan={plan}
        busy={busy}
        target={target}
        rules={rules}
        describe={(category) => categoryNames[category]}
      />
    </fieldset>
  )
}
