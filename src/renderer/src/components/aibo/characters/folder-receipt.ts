import type { ColleagueFolderInput } from '../../../../../shared/aibo/colleague-folder'

// Match the receipt against the exact list sent to the main process, after missing copies were skipped.
export function matchesFolderReceipt(
  input: ColleagueFolderInput,
  paths: readonly string[]
): boolean {
  if (input.action !== 'copy') {
    return !paths.length
  }
  if (paths.length !== input.files.length) {
    return false
  }

  let batch: string | undefined
  return input.files.every(({ category }, index) => {
    const path = paths[index]
    if (typeof path !== 'string') {
      return false
    }
    const parts = path.split(/[/\\]/u)
    const folder = parts[0]
    const name = parts.at(-1)
    batch ??= folder
    return (
      /^copy-[a-zA-Z0-9]{6}$/u.test(folder) &&
      folder === batch &&
      (category ? parts.length === 3 && parts[1] === category : parts.length === 2) &&
      !!name?.startsWith(`${String(index + 1).padStart(2, '0')}-`) &&
      name.length > 3 &&
      !/[:\p{Cc}\p{Cf}]|[. ]$/u.test(name)
    )
  })
}
