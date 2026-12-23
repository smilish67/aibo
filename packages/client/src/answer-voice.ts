import type { Emotion } from '@aibo/protocol'
import { language, tr } from '@aibo/words'

// Long answers and code remain available in full on screen.
export function spokenAnswer(text: string): { text: string; emotion: Emotion } {
  const clean = text
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, tr(' The code is on the screen. '))
    .replace(/\bhttps?:\/\/\S+/gi, tr('link'))
    .replace(
      /(?:\b(?:bearer|password|passwd|access_token|api_key|secret)\s*[:= ]+\S+|(?<!\d)\d{6}(?!\d))/giu,
      tr('hidden')
    )
    .replace(/\s+/g, ' ')
    .trim()
  let phrase = clean
  if (clean.length > 280) {
    let end = 0
    for (const { segment, index } of new Intl.Segmenter(language(), { granularity: 'grapheme' }).segment(
      clean
    )) {
      if (index + segment.length > 260) break
      end = index + segment.length
    }
    const head = clean.slice(0, end)
    const boundary = Math.max(...['. ', '? ', '! ', '。'].map((c) => head.lastIndexOf(c)))
    const word = head.lastIndexOf(' ')
    phrase = tr('{note} The rest is on the screen.', {
      note: boundary >= 20 ? head.slice(0, boundary + 1) : head.slice(0, word >= 40 ? word : end) + '…'
    })
  }
  const emotion: Emotion =
    /인증|승인|보안|주의|마감이 임박|경고|\b(?:approv|securit|careful|warning|due soon|verif)|承認|認証|注意|警告|セキュリティ|期限が近|批准|验证|即将到期/i.test(
      phrase
    )
      ? 'alert'
      : /실패|죄송|미안|할 수 없|찾지 못|어려워요|연결되지 않|않았어요|\b(?:fail|sorry|can['’]t|cannot|couldn['’]t|unable|didn['’]t|not connected)|失敗|ごめん|すみません|申し訳|できません|見つかりません|つながりません|ませんでした|失败|抱歉|对不起|无法|找不到|没能/i.test(
            phrase
          )
        ? 'apologetic'
        : /완료|저장했|만들었|열었|변경했|해결했|고마워|반가워|성공|\b(?:done|saved|created|made|opened|changed|solved|thank|nice to|success)|完了|保存しました|作りました|開きました|変更しました|解決|ありがとう|うれしい|成功|完成|已(?:保存|创建|打开|修改|解决)|谢谢|很高兴/i.test(
              phrase
            )
          ? 'happy'
          : /검토|검증|질문|분석|정리|조사|생각|확인|\b(?:review|check|question|analy|research|think|look into)|確認|検討|分析|調査|質問|整理|考え|检查|核对|问题|调研|思考|想一想|[?？]/i.test(
                phrase
              )
            ? 'thinking'
            : 'neutral'
  return { text: phrase, emotion }
}
