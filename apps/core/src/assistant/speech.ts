import { named, type Language } from '@aibo/words'

export type { Language }
export type Line = { text: string; original?: string }

// What the model writes is what the user hears. Anything a voice cannot say is
// taken out here, so an occasional stray symbol never reaches the ear.
export function plain(value: string) {
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^)]*\))*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\s)\*(\S[^*]*)\*(?=\s|$)/g, '$1$2')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim()
}
/** As long as one line may be, for the voice and as a subtitle. */
export const limit = 340
/** After so many letters a read-out is tiring. The rest can be read. */
export const heardOut = 600
function pieces(text: string): string[] {
  if (text.length <= limit) return [text]
  const cut = Math.max(
    ...[' ', ',', '、', '，', '；'].map((mark) => text.lastIndexOf(mark, limit) + 1),
    120
  )
  return [text.slice(0, cut).trim(), ...pieces(text.slice(cut).trim())].filter(Boolean)
}
const pair = /^([\s\S]*?)⟦([\s\S]*?)⟧/
// A mark and a space end a sentence. Japanese and Chinese put no space there, so after their marks
// any next letter will do, and what somebody else is quoted with stays in one piece.
const sentence =
  /^(?:「[^」\n]*」|『[^』\n]*』|“[^”\n]*[。！？]”|「(?![^」\n]*」)|『(?![^』\n]*』)|[^「『])*?(?:[.!?…。！？]+["'”’)\]」』）】]*(?=\s)|[。！？]+["'”’)\]」』）】]*(?=[^\s"'”’)\]」』）】。！？])|\n)/

/** An end mark that nothing follows for this long, in milliseconds, was one. The pieces of what goes on
 * come six a second, and a digit before it may mean that a number is only half there. */
const pause = 250
const ending = /[^\s\d][.!?…。！？]+["'”’)\]」』）】]*$/

/** Turns a stream of tokens into sentences that can be spoken as they arrive. */
export function speech(spoken: Language, shown: Language, say: (line: Line) => void) {
  const paired = spoken !== shown
  let buffer = ''
  let fenced = false
  let timer: NodeJS.Timeout | undefined
  function emit(raw: string, translation?: string) {
    const original = plain(raw)
    if (!/[\p{L}\p{N}]/u.test(original)) return
    if (!paired) return pieces(original).forEach((text) => say({ text }))
    const text = plain(translation ?? '') || original
    say({ text: text.slice(0, limit), original: original.slice(0, limit) })
  }
  function drain(end: boolean) {
    for (;;) {
      const fence = buffer.indexOf('```')
      if (fenced) {
        // Code is for the eyes. It is never read aloud.
        if (fence < 0) {
          if (end) buffer = ''
          else buffer = buffer.slice(-2)
          return
        }
        buffer = buffer.slice(fence + 3)
        fenced = false
        continue
      }
      if (fence === 0) {
        buffer = buffer.slice(3)
        fenced = true
        continue
      }
      const open = fence < 0 ? buffer : buffer.slice(0, fence)
      if (paired) {
        const match = pair.exec(open)
        if (match) {
          emit(match[1], match[2])
          buffer = buffer.slice(match[0].length)
          continue
        }
      } else {
        const match = sentence.exec(open)
        if (match) {
          emit(match[0])
          buffer = buffer.slice(match[0].length)
          continue
        }
      }
      if (end || fence > 0) {
        emit(open.replace(/[⟦⟧]/g, ''))
        buffer = buffer.slice(open.length)
        if (fence > 0) continue
      }
      return
    }
  }
  return {
    push(chunk: string) {
      clearTimeout(timer)
      buffer += chunk
      drain(false)
      if (!paired && !fenced && ending.test(buffer)) timer = setTimeout(drain, pause, true)
    },
    flush() {
      clearTimeout(timer)
      drain(true)
    }
  }
}

/** What the user reads of a reply that was written for a voice in another language. */
export function readable(text: string) {
  const subtitle = /[^\n⟦⟧]*⟦([\s\S]*?)⟧\s*/g
  return text.replace(subtitle, (_, line: string) => line.trim() + '\n').trim()
}

const said = {
  en: ['English', 'English sentence.', 'English subtitle'],
  ko: ['Korean', '한국어 문장.', '한국어 자막'],
  ja: ['Japanese', '日本語の文。', '日本語の字幕'],
  zh: ['Mandarin Chinese', '中文句子。', '中文字幕']
} satisfies Record<Language, string[]>
/** `last`: only its last words are heard. */
export function speakingRules(spoken: Language, shown: Language, last = false) {
  const [name, line] = said[spoken]
  if (last)
    return [
      `Your last words go out as your voice. Write them in short, natural spoken ${name}, whatever language the user speaks, without markup, lists, addresses or code.`,
      ...(spoken === shown
        ? []
        : [
            `The user reads along in ${named[shown]} subtitles. So write each of these sentences on a line of its own, exactly like this: ${line} ⟦${said[shown][2]}⟧`
          ])
    ].join('\n')
  if (spoken === shown)
    return `What you write goes straight out as your voice. Write only short, natural spoken ${name}, whatever language the user speaks. No markup, lists, tables, addresses or code.`
  return [
    `You speak ${name}. What you write goes straight out as your voice, and the user reads along in ${named[shown]} subtitles.`,
    `Write every sentence you say on a line of its own, exactly like this: ${line} ⟦${said[shown][2]}⟧`,
    `Don't translate the subtitles word for word, put them in natural ${named[shown]}. No sentences without a subtitle, no markup, lists or code.`,
    'Keep to this form whatever language the user speaks.'
  ].join('\n')
}
