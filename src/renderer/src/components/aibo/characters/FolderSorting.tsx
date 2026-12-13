import { useId, useLayoutEffect, useRef } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import {
  folderCategories,
  isFolderCategory,
  folderExtension,
  type FolderCategory
} from '../../../../../shared/aibo/colleague-folder'
import type { AreaFile } from '../files/file-library'
import { preferredCategory } from './folder-rules'
import { planFolderFiles, type FileCategories, type FolderPlan } from './folder-actions'

export function useCategoryNames(): Record<FolderCategory, string> {
  const t = useTranslate()
  return {
    documents: t('aibo.folder_category_documents', 'Documents'),
    tables: t('aibo.folder_category_tables', 'Tables'),
    images: t('aibo.folder_category_images', 'Images'),
    audio: t('aibo.folder_category_audio', 'Audio'),
    video: t('aibo.folder_category_video', 'Video'),
    archives: t('aibo.folder_category_archives', 'Archives'),
    code: t('aibo.folder_category_code', 'Code'),
    other: t('aibo.folder_category_misc', 'Other')
  }
}

type SortingProps = {
  rules: ReadonlyMap<string, FolderCategory>
  plan: FolderPlan
  busy: boolean
  fileName: (file: AreaFile) => string
  onChange: (plan: FolderPlan) => void
}

export function FolderSorting({ rules, plan, busy, fileName, onChange }: SortingProps) {
  const t = useTranslate()
  const names = useCategoryNames()
  const { selected, categories } = plan
  const enabled = !!categories
  const hint = useId()
  const heading = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (enabled) {
      heading.current?.scrollIntoView({ block: 'nearest', behavior: motionSafeScrollBehavior() })
    }
  }, [enabled])

  return (
    <div className="min-w-0 space-y-2">
      <div ref={heading} className="scroll-mb-12 space-y-1">
        <Label variant="dialog" className="min-h-7 w-fit cursor-pointer">
          <Checkbox
            checked={enabled}
            disabled={busy}
            aria-describedby={enabled ? hint : undefined}
            onCheckedChange={(value) => onChange(planFolderFiles(selected, value === true, rules))}
          />
          {t('aibo.folder_sort', 'Organize by type')}
        </Label>
        {enabled && (
          <p id={hint} className="text-xs text-muted-foreground">
            {t(
              'aibo.folder_sort_hint',
              'Suggestions use file extensions only. Reselecting a file or turning sorting back on restores the suggested categories.'
            )}
          </p>
        )}
      </div>
      {!!categories?.size && (
        <ul
          aria-label={t('aibo.folder_sort_preview', 'Category preview')}
          className="divide-y rounded-md border px-2"
        >
          {Array.from(categories, ([file, category]) => {
            const name = fileName(file)
            const suggested = preferredCategory(file.title, rules)
            const ext = folderExtension(file.title)
            return (
              <li
                key={file.id}
                className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 py-1.5"
              >
                <div className="min-w-0 flex-1 basis-44 py-1.5">
                  <bdi className="block text-sm [overflow-wrap:anywhere]">{name}</bdi>
                  {category === suggested && ext && rules.has(ext) && (
                    <span className="text-xs text-muted-foreground">
                      {t('aibo.sort_rule_applied', 'Saved rule for .{{ext}}', { ext })}
                    </span>
                  )}
                  {category !== suggested && (
                    <span className="text-xs text-muted-foreground">
                      {t('aibo.folder_sort_changed', 'Changed from {{category}}', {
                        category: names[suggested]
                      })}
                    </span>
                  )}
                </div>
                <Select
                  value={category}
                  disabled={busy}
                  onValueChange={(value) => {
                    if (isFolderCategory(value)) {
                      onChange({ selected, categories: new Map(categories).set(file, value) })
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    density="compact"
                    className="w-32 max-w-full scroll-my-2"
                    aria-label={t('aibo.folder_sort_category', 'Category for {{name}}', { name })}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" align="end">
                    {folderCategories.map((option) => (
                      <SelectItem key={option} value={option}>
                        {names[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function FolderCategoryCounts({ categories }: { categories: FileCategories }) {
  const t = useTranslate()
  const names = useCategoryNames()
  const counts = new Map<FolderCategory, number>()
  for (const category of categories.values()) {
    counts.set(category, (counts.get(category) ?? 0) + 1)
  }
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium tabular-nums">
      {folderCategories.map((category) => {
        const count = counts.get(category)
        return count ? (
          <span key={category}>
            {t('aibo.folder_sort_count', '{{category}} · {{count}}', {
              category: names[category],
              count
            })}
          </span>
        ) : null
      })}
    </div>
  )
}
