import type { Message, Voice } from './domain'

export const spokenLanguage = (voice: Voice) => (voice.language.startsWith('ja') ? 'ja' : 'en')
export function speakable(text: string, lang: 'ja' | 'en') {
  if (!text || text.length > 1400 || /\p{Script=Hangul}/u.test(text)) return false
  const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text)
  return lang === 'ja' ? japanese : !japanese && /[a-z]/i.test(text)
}

export function speechLine(message: Message, voice: Voice) {
  if (voice.engine !== 'amadeus') return message.body
  const lang = spokenLanguage(voice)
  const text = message.speech && message.speechLanguage === lang ? message.speech : message.body
  return speakable(text, lang) ? text : ''
}

export function streamText(text: string) {
  // Keep protocol lines, including an incomplete marker split across chunks, out of the transcript.
  const i = text.search(/(?:^|\n)[ \t]*\[(?:speech:|mood:|aibo\])/)
  if (i >= 0) return text.slice(0, i)
  const j = text.lastIndexOf('\n')
  const last = text.slice(j + 1).trimStart()
  if (
    last &&
    ('[speech:'.startsWith(last) || '[mood:'.startsWith(last) || '[aibo]'.startsWith(last))
  )
    return text.slice(0, Math.max(j, 0))
  return text
}
