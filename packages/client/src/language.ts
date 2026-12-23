import { useEffect, useState } from 'react'
import { language, languages, type Language } from '@aibo/words'
import { request } from './transport.ts'

/** Core answers in the new language, and every page that hears it starts anew (transport.ts). */
export const chooseLanguage = (which: Language) =>
  request('/api/language', { method: 'PUT', body: JSON.stringify({ language: which }) })

/** True while nobody has said yet which language they want. */
export function useLanguageOpen() {
  const [open, set] = useState(false)
  useEffect(() => {
    let current = true
    request<{ chosen: boolean }>('/api/language').then(
      ({ chosen }) => current && set(!chosen),
      () => {}
    )
    return () => {
      current = false
    }
  }, [])
  return [open, () => set(false)] as const
}

export type Speaking = {
  language: Language
  subtitles: 'both' | 'translated' | 'original' | 'off'
}
/** Until Core has said more, she speaks what the app speaks. */
export const speaking = (): Speaking => ({ language: language(), subtitles: 'both' })
/** Every language by the name it has for itself. */
export const voices: Record<Language, string> = { ...languages, zh: '中文' }
/** An installed Amadeus voice knows these two (characters/voices.ts). */
export const engineSpeaks = (which: Language) => which === 'ja' || which === 'en'

type Line = { text: string; original?: string }
/** What stands under her: a line to read, and the one that was heard if it is another. */
export function subtitle({ text, original }: Line, { language: spoken, subtitles }: Speaking) {
  if (spoken === language()) return { main: text }
  return {
    main: subtitles === 'original' ? (original ?? text) : text,
    under: subtitles === 'both' && original !== text ? original : undefined
  }
}
