import type { Emotion } from '@aibo/protocol'

// Long answers and code remain available in full on screen.
export function spokenAnswer(text: string): { text: string; emotion: Emotion } {
  const clean = text
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, ' 코드 블록은 화면에서 확인하세요. ')
    .replace(/\bhttps?:\/\/\S+/gi, '링크')
    .replace(
      /(?:\b(?:bearer|password|passwd|access_token|api_key|secret)\s*[:= ]+\S+|(?<!\d)\d{6}(?!\d))/giu,
      '가림'
    )
    .replace(/\s+/g, ' ')
    .trim()
  let phrase = clean
  if (clean.length > 280) {
    let end = 0
    for (const { segment, index } of new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(
      clean
    )) {
      if (index + segment.length > 260) break
      end = index + segment.length
    }
    const head = clean.slice(0, end)
    const boundary = Math.max(...['. ', '? ', '! ', '。'].map((c) => head.lastIndexOf(c)))
    const word = head.lastIndexOf(' ')
    phrase =
      (boundary >= 20 ? head.slice(0, boundary + 1) : head.slice(0, word >= 40 ? word : end) + '…') +
      ' 나머지는 화면에서 확인해 주세요.'
  }
  const emotion: Emotion = /인증|승인|보안|주의|마감이 임박|경고/.test(phrase)
    ? 'alert'
    : /실패|죄송|미안|할 수 없|찾지 못|어려워요|연결되지 않|않았어요/.test(phrase)
      ? 'apologetic'
      : /완료|저장했|만들었|열었|변경했|해결했|고마워|반가워|성공/.test(phrase)
        ? 'happy'
        : /검토|검증|질문|분석|정리|조사|생각|확인|[?？]/.test(phrase)
          ? 'thinking'
          : 'neutral'
  return { text: phrase, emotion }
}
