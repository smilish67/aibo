import { insertBoundedFilenameSuffix } from '../file-names/bounded-filename-suffix'

/** Aibo displays the second copy as name (2).ext. */
export function copyNameCandidate(originalName: string, copy: number): string {
  const dotIndex = originalName.lastIndexOf('.')
  const suffix = ` (${copy + 1})`
  return insertBoundedFilenameSuffix(
    originalName,
    dotIndex > 0 ? dotIndex : originalName.length,
    suffix,
    { maxLength: 200, countsBytes: true }
  )
}

/** Choose the first free sibling without replacing a previously imported file. */
export async function deconflictCopyName(
  originalName: string,
  isTaken: (name: string) => Promise<boolean>
): Promise<string> {
  if (!(await isTaken(originalName))) {
    return originalName
  }
  let counter = 1
  while (counter < 10000) {
    const candidate = copyNameCandidate(originalName, counter)
    if (!(await isTaken(candidate))) {
      return candidate
    }
    counter += 1
  }
  throw new Error(
    `Could not generate a unique name for '${originalName}' after ${counter} attempts`
  )
}
