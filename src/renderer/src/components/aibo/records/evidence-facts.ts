type Fact = { text: string; value: number; subject: string; reply: number }
type Difference = { before: string; after: string; reply: number }

const quantity =
  /(?<![\d.,:/+~-])(?:\d{4}[-./]\s*\d{1,2}[-./]\s*\d{1,2}|(?:\d{4}\s*년\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일|(?:오[전후]\s*)?\d{1,2}(?::\d{2}|\s*시(?!간|험|작|스템)(?:\s*\d{1,2}\s*분)?)|(?:\d{1,3}(?:,\d{3}){1,4}|\d{1,12})(?:\.\d{1,6})?\s*(?:만\s*원|원|시간|분|초|일|개월|개|명|퍼센트|%|ms|kg))(?![\dA-Za-z:])/giu
const ambiguous =
  /[?~]|아니|아닌|없|않|유지|그대로|취소|보류|미정|제안|가정|불가|할까|안\s*(?:바|되|됨|함|했|해|변경)|\b(?:no|not|unchanged|cancelled)\b/iu

function normalize(text: string): [string, number] | undefined {
  const raw = text.toLowerCase().replace(/[\s,]/gu, '')
  const numbers = raw.split(/\D+/u).filter(Boolean).map(Number)
  if ((raw.includes('월') && raw.endsWith('일')) || /^\d{4}[-./]\d{1,2}[-./]\d{1,2}$/u.test(raw)) {
    const [year, month, day] = numbers.length === 2 ? [2000, ...numbers] : numbers
    const date = new Date(Date.UTC(year, month - 1, day))
    if (date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
      return [numbers.length === 2 ? 'month-day' : 'date', date.getTime()]
    }
    return
  }
  if (raw.includes(':') || /시(?!간)/u.test(raw)) {
    const [hour, minute = 0] = numbers
    const period = raw.startsWith('오')
    if (minute < 60 && (period ? hour >= 1 && hour <= 12 : hour < 24)) {
      const h = period ? (hour % 12) + (raw.startsWith('오후') ? 12 : 0) : hour
      return ['clock', h * 60 + minute]
    }
    return
  }
  const unit = raw.replace(/^[\d.]+/u, '')
  const value = Number.parseFloat(raw)
  if (unit === '만원') {
    return ['원', Number((value * 10_000).toFixed(6))]
  }
  return [unit === '퍼센트' ? '%' : unit, value]
}

function subject(prefix: string) {
  return prefix
    .toLowerCase()
    .replace(/(?:변경|정정|수정|바뀐|조정|이제|기존|확정|결정)[:\s]*$/u, '')
    .trim()
    .split(/[^\p{L}\d]+/u)
    .filter(Boolean)
    .slice(-2)
    .map((word) => word.replace(/(?<=\p{L})(?:은|는|이|가|을|를)$/u, ''))
    .join(' ')
}

function extract(messages: readonly string[]) {
  const facts = new Map<string, Fact | null>()
  messages.forEach((message, reply) => {
    // Exclude channelSource timestamps and trailing file labels from both facts and subjects.
    const body = message
      .normalize('NFKC')
      .replace(/^\d{4}\. \d{1,2}\. \d{1,2}\. (?:오[전후] )?\d{1,2}:\d{2}  (?:[^\n·]+ · )?/gmu, '')
      .replace(/ \[[^[\]\n]+\]$/gmu, '')
    for (const line of body.split('\n')) {
      const uncertain = ambiguous.test(line)
      let start = 0
      for (const match of line.matchAll(quantity)) {
        const text = match[0]
        const label = subject(line.slice(start, match.index))
        start = match.index + text.length
        const parsed = normalize(text)
        if (!parsed) {
          continue
        }
        const [unit, value] = parsed
        const previous = facts.get(unit)
        const unlabeled = !label && !/^(?:으?로|까지|$|[.,!?\s])/u.test(line.slice(start))
        if (uncertain || unlabeled || previous === null || (previous && previous.value !== value)) {
          facts.set(unit, null)
        } else if (!previous || !previous.subject) {
          facts.set(unit, { text, value, subject: label, reply })
        }
      }
    }
  })
  return facts
}

export function evidenceFacts(baseline: string, replies: readonly string[]): Difference[] {
  const old = extract([baseline])
  const differences: Difference[] = []
  for (const [unit, next] of extract(replies)) {
    const prior = old.get(unit)
    if (!prior || !next || prior.value === next.value) {
      continue
    }
    const a = prior.subject
    const b = next.subject
    if (a && b && a !== b && !a.endsWith(` ${b}`) && !b.endsWith(` ${a}`)) {
      continue
    }
    differences.push({ before: prior.text, after: next.text, reply: next.reply })
  }
  return differences
}
