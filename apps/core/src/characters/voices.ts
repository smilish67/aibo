import { language, locale, type Language } from '@aibo/words'
import { piperVoices } from '../desktop/piper.ts'
import { systemVoices } from './system-voice.ts'

/** A voice installed on this PC. Windows says of it zh-CN, Piper cmn or en-us. */
export type Installed = { id: string; speaks: string }

// Windows needs a moment to tell, and nobody installs a voice between two sentences.
let known: { at: number; list: Installed[] } | undefined
async function fromWindows(signal: AbortSignal) {
  if (known && Date.now() - known.at < 60_000) return known.list
  const list = (await systemVoices(signal).catch(() => [])).map((v) => ({
    id: 'Windows · ' + v.name,
    speaks: v.culture
  }))
  known = list.length ? { at: Date.now(), list } : undefined
  return list
}
export async function voicesHere(dataRoot: string, signal: AbortSignal): Promise<Installed[]> {
  const [windows, piper] = await Promise.all([fromWindows(signal), piperVoices(dataRoot)])
  return [...windows, ...piper.map((v) => ({ id: v.name, speaks: v.language }))]
}

const other: Partial<Record<Language, string>> = { zh: 'cmn' }
export const speaksIn = (voice: Installed, which: Language) =>
  voice.speaks.toLowerCase().startsWith(which) || voice.speaks === other[which]

/** The voice of an Amadeus installation knows these two and no others. */
export const engineSpeaks = (which: Language) => which === 'ja' || which === 'en'

/**
 * What the recognition should expect to hear. English is what everyone starts with, so there it
 * listens for itself which language somebody speaks.
 */
export const expected = () => (language() === 'en' ? 'auto' : language())
