export type Language = 'ko' | 'ja' | 'en'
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
const limit = 340
function pieces(text: string): string[] {
  if (text.length <= limit) return [text]
  const cut = Math.max(text.lastIndexOf(' ', limit), text.lastIndexOf(',', limit), 120)
  return [text.slice(0, cut).trim(), ...pieces(text.slice(cut).trim())].filter(Boolean)
}
const pair = /^([\s\S]*?)⟦([\s\S]*?)⟧/

/** Turns a stream of tokens into sentences that can be spoken as they arrive. */
export function speech(language: Language, say: (line: Line) => void) {
  let buffer = ''
  let fenced = false
  function emit(raw: string, translation?: string) {
    const original = plain(raw)
    if (!/[\p{L}\p{N}]/u.test(original)) return
    if (language === 'ko') return pieces(original).forEach((text) => say({ text }))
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
      if (language !== 'ko') {
        const match = pair.exec(open)
        if (match) {
          emit(match[1], match[2])
          buffer = buffer.slice(match[0].length)
          continue
        }
      } else {
        const match = /^[\s\S]*?(?:[.!?…。！？]+["'”’)\]]*(?=\s)|\n)/.exec(open)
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
      buffer += chunk
      drain(false)
    },
    flush: () => drain(true)
  }
}

/** The Korean reading of a reply written for a foreign voice. */
export function readable(text: string, language: Language) {
  if (language === 'ko') return text.trim()
  const lines: string[] = []
  const rest = text.replace(/[^\n⟦⟧]*⟦([\s\S]*?)⟧/g, (_, line: string) => {
    lines.push(line.trim())
    return ''
  })
  return lines.length ? [...lines, rest.trim()].filter(Boolean).join('\n') : text.trim()
}

const names = { ko: '한국어', ja: '일본어', en: '영어' }
export function speakingRules(language: Language) {
  if (language === 'ko')
    return '네가 쓰는 글은 그대로 목소리로 나가. 짧고 자연스러운 한국어 말로만 써. 표시 기호, 목록, 표, 주소, 코드는 쓰지 마.'
  return [
    '너는 ' +
      names[language] +
      '로 말해. 네가 쓰는 글은 그대로 목소리로 나가고, 사용자는 한국어 자막으로 읽어.',
    '말하는 문장마다 한 줄에 하나씩 정확히 이 형식으로 써: ' +
      (language === 'ja' ? '日本語の文。 ⟦한국어 자막⟧' : 'English sentence. ⟦한국어 자막⟧'),
    '자막은 직역하지 말고 한국어로 자연스럽게 옮겨. 자막 없는 문장, 표시 기호, 목록, 코드는 쓰지 마.',
    '사용자가 어떤 언어로 말하든 이 형식은 그대로 지켜. 문서, 이슈, 파일에 쓰는 글은 사용자가 따로 말하지 않으면 한국어로 써.'
  ].join('\n')
}
