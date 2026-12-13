import { z } from 'zod'
import {
  folderCategories,
  folderExtension,
  suggestFolderCategory,
  type FolderCategory
} from '../../../../../shared/aibo/colleague-folder'

// An area owns its rules. No file name, path, content or prompt belongs in this list.
const folderRule = z.strictObject({
  personId: z.string().min(1).max(128),
  extension: z.string().regex(/^[a-z0-9]{1,16}$/u),
  category: z.enum(folderCategories)
})
export type FolderRule = z.infer<typeof folderRule>

// Ignore an unusable preference without blocking access to the area's other documents.
export const folderRulesSchema = z
  .array(z.unknown())
  .transform((rows) => {
    const rules: FolderRule[] = []
    for (const row of rows) {
      const parsed = folderRule.safeParse(row)
      if (parsed.success) {
        rules.push(parsed.data)
      }
    }
    return rules
  })
  .optional()
  .catch(undefined)

export function rulesFor(rules: readonly FolderRule[] | undefined, personId: string) {
  const lookup = new Map<string, FolderCategory>()
  for (const rule of rules ?? []) {
    if (rule.personId === personId) {
      lookup.set(rule.extension, rule.category)
    }
  }
  return lookup
}

export function preferredCategory(
  name: string,
  rules: ReadonlyMap<string, FolderCategory>
): FolderCategory {
  const ext = folderExtension(name)
  return (ext && rules.get(ext)) || suggestFolderCategory(name)
}

export function changeRule(
  rules: readonly FolderRule[] | undefined,
  personId: string,
  extension: string,
  category?: FolderCategory
): FolderRule[] | undefined {
  const next = (rules ?? []).filter(
    (rule) => rule.personId !== personId || rule.extension !== extension
  )
  if (category) {
    next.push(folderRule.parse({ personId, extension, category }))
  }
  return next.length ? next : undefined
}
