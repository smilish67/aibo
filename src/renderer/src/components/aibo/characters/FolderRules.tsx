// @protected-copy scope=file
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  folderExtension,
  suggestFolderCategory,
  type FolderCategory
} from '../../../../../shared/aibo/colleague-folder'
import { updateArea, useAreas } from '../area-store'
import { currentFolder, type FolderPlan, type FolderTarget } from './folder-actions'
import { changeRule, rulesFor } from './folder-rules'

export function useFolderRules(target: FolderTarget) {
  const rows = useAreas((state) =>
    state.profileId === target.profileId
      ? state.areas.find((area) => area.id === target.area.id)?.folderRules
      : undefined
  )
  return useMemo(() => rulesFor(rows, target.person.id), [rows, target.person.id])
}

function proposals({ categories }: FolderPlan) {
  const choices = new Map<string, FolderCategory | null>()
  for (const [file, category] of categories ?? []) {
    const ext = folderExtension(file.title)
    if (ext) {
      choices.set(ext, choices.has(ext) && choices.get(ext) !== category ? null : category)
    }
  }
  return choices
}

type Props = {
  target: FolderTarget
  busy: boolean
  rules: ReadonlyMap<string, FolderCategory>
  plan: FolderPlan
  describe: (category: FolderCategory) => string
}

export function FolderRules({ target, busy, rules, plan, describe }: Props) {
  const t = useTranslate()
  const changes = [...proposals(plan)].filter(
    ([ext, category]) => category !== (rules.get(ext) ?? suggestFolderCategory(`file.${ext}`))
  )
  if (!rules.size && !changes.length) {
    return null
  }

  function setRule(extension: string, category?: FolderCategory) {
    if (busy || !currentFolder(target)) {
      return
    }
    updateArea(target.area.id, (current) => ({
      folderRules: changeRule(current.folderRules, target.person.id, extension, category)
    }))
  }

  return (
    <section className="min-w-0 space-y-1 border-t pt-3">
      <h3 className="text-sm font-medium">
        {t('aibo.sort_rules_title', 'Sorting rules for {{name}}', { name: target.person.name })}
      </h3>
      <p className="text-xs text-muted-foreground">
        {t(
          'aibo.sort_rules_scope',
          'Applies to new selections in this area. Current choices and existing copies stay as they are.'
        )}
      </p>
      <ul className="scrollbar-sleek max-h-36 overflow-y-auto">
        {changes.map(([ext, category]) => (
          <li key={ext} className="flex flex-wrap items-center gap-1 py-1 text-xs">
            {category ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setRule(ext, category)}
              >
                {t('aibo.sort_rules_remember', 'Remember .{{ext}} as {{category}}', {
                  ext,
                  category: describe(category)
                })}
              </Button>
            ) : (
              <p className="text-muted-foreground">
                {t(
                  'aibo.sort_rules_conflict',
                  'Different choices for .{{ext}} will only apply this time.',
                  { ext }
                )}
              </p>
            )}
          </li>
        ))}
        {[...rules].map(([ext, category]) => (
          <li key={ext} className="flex flex-wrap items-center gap-1 text-xs">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {t('aibo.sort_rules_saved', '.{{ext}} → {{category}}', {
                ext,
                category: describe(category)
              })}
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost-muted-inset"
              disabled={busy}
              onClick={() => setRule(ext)}
            >
              {t('aibo.sort_rules_remove', 'Forget .{{ext}} rule', { ext })}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
