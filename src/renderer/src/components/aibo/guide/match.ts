export type GuideEntry = {
  key: string
  name: string
  project: string
  area: string
  instructions: string
}

export type GuideMatch = {
  key: string
  reason: 'name' | 'area' | 'role' | 'other'
  explicit: boolean
  suggested: boolean
}

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ')
}

const particle =
  /(?:으로부터|한테서|에게서|에서는|으로는|에게|한테|에서|으로|부터|까지|처럼|대로|하고|이랑|랑|께|은|는|이|가|을|를|에|와|과|도|로|의|만)$/u
const recipient = /^(?:님)?(?:에게|한테|께)(?:만|요|도|는)?$/u
const ignore = new Set([
  '이번',
  '다음',
  '오늘',
  '부탁',
  '부탁해',
  '맡겨',
  '주세요',
  '해줘',
  '해주세요',
  '영역',
  '프로젝트',
  '담당',
  '업무',
  '작업',
  'please',
  'have',
  'ask',
  'the',
  'for',
  'and',
  'to',
  'this'
])

function terms(text: string) {
  const words = new Set<string>()
  for (const word of text.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []) {
    const stem = word.replace(particle, '').replace(/(?:해줘|해요|해주세요|해|하기)$/u, '')
    const term = stem.length >= 2 ? stem : word
    if (term.length >= 2 && !ignore.has(term)) {
      words.add(term)
    }
  }
  return words
}

function overlap(query: Set<string>, text: string) {
  let count = 0
  for (const term of terms(text)) {
    if (query.has(term)) {
      count++
    }
  }
  return count
}

type Mention = {
  start: number
  end: number
  tagged: boolean
  addressed: boolean
  indirect: boolean
}

// Labels are user input. Match literally, including punctuation, without interpolating a regexp.
function mentions(text: string, label: string) {
  const found: Mention[] = []
  if (!label) {
    return found
  }
  for (let i = text.indexOf(label); i >= 0; i = text.indexOf(label, i + label.length)) {
    const tagged = text[i - 1] === '@'
    const start = tagged ? i - 1 : i
    if (/[\p{L}\p{M}\p{N}_@./+-]$/u.test(text.slice(Math.max(0, start - 2), start))) {
      continue
    }
    const tail = text.slice(i + label.length, i + label.length + 16)
    const suffix = tail.match(/^[\p{L}\p{M}\p{N}_]+/u)?.[0] ?? ''
    const addressed = recipient.test(suffix)
    const indirect = !addressed && !/^(?:님|아|야)?$/u.test(suffix)
    if (indirect && suffix.replace(/^님/u, '').replace(particle, '') !== '') {
      continue
    }
    if (/^(?:[-+/@_]|[.][\p{L}\p{N}])/u.test(tail.slice(suffix.length))) {
      continue
    }
    found.push({ start, end: i + label.length + suffix.length, tagged, addressed, indirect })
  }
  return found
}

const refusal =
  /말[고구아자도라]|지\s*마|않|아니|아닌|제외|빼고|취소|금지|대신|(?:^|\s)(?:안|못)(?:\s|맡|보내|부탁|전달|해)|\b(?:no|not|never|except|instead|without|exclude|avoid|cancel|don['’]?t|won['’]?t|shouldn['’]?t)\b/u
const uncertain =
  /[?？“”‘’"'「」]|(?:검색|찾아|누구|어디|보낸|맡긴|부탁했던|부탁한|아니면|또는|혹은|둘\s*다|두\s*명|각각)|\b(?:search|find|lookup|who|where|or|and)\b/u
const requestEnd =
  /(?:맡겨|부탁해|부탁드려|전달해|배정해|보내|검토해|확인해|정리해|비교해|전해|해(?=\s*(?:줘|주|줄)))\s*(?:줘|줘요|주세요|주십시오|주실래요|줄래|줄래요|요)?$/u
const englishRequest =
  /^(?:to )?(?:review|check|compare|edit|write|prepare|summarize|research|translate|proofread|handle|analyze|test|fix|verify)\b/u

function direct(text: string, hit: Mention) {
  if (hit.indirect) {
    return false
  }
  const before = text.slice(0, hit.start).trim()
  const next = text.slice(hit.end).trim()
  if (hit.tagged || hit.addressed) {
    return (
      !next ||
      requestEnd.test(next) ||
      englishRequest.test(next) ||
      /(?:검토|검수|부탁|요청|부탁합니다|부탁드립니다)$/u.test(next)
    )
  }
  if (/^(?:please )?(?:have|ask|let)$/u.test(before)) {
    return englishRequest.test(next)
  }
  return !before && /^[,:]/u.test(next) && requestEnd.test(next)
}

// A leading vocative can address the guide when a task separates the two names.
function vocative(text: string, hit: Mention, target: Mention) {
  return (
    !hit.tagged &&
    !hit.addressed &&
    !hit.indirect &&
    hit.start === 0 &&
    hit.end < target.start &&
    /^,\s*[\p{L}\p{N}].*(?:은|는|을|를)\s*$/u.test(text.slice(hit.end, target.start))
  )
}

function addressedName(text: string, byName: Map<string, Mention[]>) {
  const recipients = text.match(/(?:한테|에게|(?<!함)께)(?:만|요|도|는)?(?![\p{L}\p{N}])/gu) ?? []
  if (uncertain.test(text) || (text.match(/@/gu)?.length ?? 0) > 1 || recipients.length > 1) {
    return
  }
  const all = Array.from(byName, ([name, hits]) => hits.map((hit) => ({ name, hit }))).flat()
  const candidates = all.filter(({ hit }) => direct(text, hit))
  const target = candidates.find(({ hit }) => hit.addressed || hit.tagged) ?? candidates[0]
  if (
    !target ||
    (recipients.length > 0 && !target.hit.addressed) ||
    (text.includes('@') && !target.hit.tagged) ||
    all.some(({ name, hit }) => name !== target.name && !vocative(text, hit, target.hit))
  ) {
    return
  }
  return target.name
}

export function rankDestinations(text: string, entries: readonly GuideEntry[]): GuideMatch[] {
  const input = normalize(text)
    .replace(/[.!。…]+$/gu, '')
    .trim()
  const words = terms(input)
  const byName = new Map<string, Mention[]>()
  for (const entry of entries) {
    const name = normalize(entry.name)
    if (!byName.has(name)) {
      byName.set(name, mentions(input, name))
    }
  }
  const negative = refusal.test(input)
  const directName = negative ? undefined : addressedName(input, byName)
  const ranked = entries.map((entry) => {
    const name = normalize(entry.name)
    const hits = byName.get(name) ?? []
    const labels = new Set([normalize(entry.project), normalize(entry.area)])
    labels.delete(name)
    const matched = [...labels].filter((label) => mentions(input, label).length > 0)
    const context = matched.length
    const partial = overlap(words, [...labels].join(' '))
    const role = overlap(words, normalize(entry.instructions))
    const reason: GuideMatch['reason'] = hits.length
      ? 'name'
      : context || partial
        ? 'area'
        : role
          ? 'role'
          : 'other'
    const intent = hits.some((hit) => hit.addressed || hit.tagged || direct(input, hit))
    const priority = name === directName ? 4 : intent ? 3 : hits.length ? 2 : context ? 1 : 0
    return {
      key: entry.key,
      name,
      reason,
      priority,
      matched,
      context,
      relevance: partial * 2 + role
    }
  })
  ranked.sort(
    (a, b) => b.priority - a.priority || b.context - a.context || b.relevance - a.relevance
  )
  const first = ranked[0]
  return ranked.map((row) => {
    const suggested =
      row.reason !== 'other' &&
      !negative &&
      row.priority === first.priority &&
      row.context === first.context &&
      row.relevance === first.relevance
    // Role overlap can suggest a colleague, but cannot resolve two people with the same name.
    const explicit =
      suggested &&
      row.name === directName &&
      row === first &&
      !ranked.some(
        (candidate) =>
          candidate !== row &&
          (candidate.key === row.key ||
            (candidate.name === row.name &&
              (candidate.context === row.context ||
                candidate.matched.some((label) => !row.matched.includes(label)))))
      )
    return { key: row.key, reason: row.reason, suggested, explicit }
  })
}
