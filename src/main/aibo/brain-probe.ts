import type { BrainExecutable } from './brain-executable'
import { withBrainProcess } from './brain-process'

/** Main calls this only after the user approves executing this exact file for registration. */
export async function probeBrain(
  executable: BrainExecutable,
  signal: AbortSignal
): Promise<boolean> {
  try {
    return await withBrainProcess(executable, signal, { kind: 'probe', run: () => true })
  } catch {
    return false
  }
}
