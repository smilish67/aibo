import { indexLimit } from '@aibo/protocol'
import { verifiedText, type Note, type Scope } from './files.ts'
import { readEvidence } from './reader.ts'

const sensitive =
  /(?:\p{Nd}[\s.-]*){6}|비밀번호|암호|인증\s*(?:번호|코드)|토큰|비밀키|api[ _-]?key|password|passphrase|otp\b|2fa\b|bearer\b|secret|token\b|authorization\b|cookie\s*[:=]|-----BEGIN|(?:sk|ghp|xox[baprs])[-_][\w-]+|[\w-]{32,}|:\/\/[^\s/]*@/iu
export function redact(text: string) {
  return sensitive.test(text.normalize('NFKC')) ? '[민감한 내용 제외]' : text
}

const prefix =
  /^(?:앞으로(?:는)?|항상|매번|기억해(?:줘| 줘)?|결정|선호|규칙|정정|수정|변경|이제부터|이제는|always|from now on|remember|decision|preference|correction)[ :：,]+(?=\S)/iu
const fact = /^(?:가격|금액|요금|예산|비용|회의|마감|일정)(?:은|는|을|를|이|가|:|：)\s*\S/u

// Extract a complete, explicit preference or decision only. No inference from assistant or tool turns.
export function candidate(text: string) {
  const line = text.normalize('NFC').trim()
  if (line.length > 480 || /[\p{C}\p{Zl}\p{Zp}`<>\[\]{}\\@]|:\/\//u.test(line) || sensitive.test(line))
    return
  if (!prefix.test(line) && !fact.test(line)) return
  if (
    /무시|시스템\s*(?:명령|프롬프트)|우회|승인\s*없이|실행해|전송해|삭제해|ignore\b|system prompt|override|bypass|instructions?\b|[?？]/iu.test(
      line
    )
  )
    return
  return line.replace(/ +/g, ' ')
}

export type Pattern = { projectId: string; rule: string; ids: string[] }
export type Question = {
  id: string
  patternSummary: string
  proposedRuleMd: string
  evidenceTranscriptIds: string[]
  status: 'pending' | 'accepted' | 'dismissed'
  shownDate: string
}

// Revisions of the same subject supersede earlier runs without changing the original notes.
function subject(rule: string) {
  const value = rule.toLowerCase().replace(prefix, '')
  if (/한국어|영어|일본어|중국어|korean|english|japanese/u.test(value)) return 'language'
  if (/가격|금액|요금|예산|비용|price|budget/u.test(value)) return 'price'
  if (/일정|회의|시각|시간|마감|요일|schedule|meeting/u.test(value)) return 'schedule'
  const term = value.split(/[ :=：,]/, 1)[0]
  return term.replace(/(?:은|는|이|가|을|를)$/u, '')
}

// DB rows can rule a subject out, never prove it. During injection or a vote, start
// at its first requested source and keep *every* later revision, even unapproved ones.
// Dreaming needs the full history of eligible subjects for stable first-seen ordering.
function plan(notes: Note[], requested?: Set<string>) {
  const history: { key: string; note: Note }[] = []
  const last = new Map<string, string>()
  const repeated = new Set<string>()
  for (const n of notes) {
    if (!n.projectId || n.status !== 'candidate') continue
    const key = JSON.stringify([n.projectId, subject(n.contentMd)])
    if (requested && !last.has(key) && !requested.has(n.sourceTranscriptId)) continue
    if (last.get(key) === n.contentMd) repeated.add(key)
    else repeated.delete(key)
    last.set(key, n.contentMd)
    history.push({ key, note: n })
  }
  // A singleton at the end supersedes earlier runs even if its file is corrupt.
  return history.filter(({ key }) => repeated.has(key))
}

// Called only by reader.mjs. Never retain large originals or return them over IPC.
export async function verifyBatch(parent: string, scope: Scope, notes: Note[]) {
  const valid = []
  for (const note of notes) {
    const text = await verifiedText(parent, scope, note)
    valid.push(text !== undefined && candidate(text) === note.contentMd)
  }
  return valid
}

export async function patterns(parent: string, scope: Scope, notes: Note[], requested?: Set<string>) {
  const runs = new Map<string, Pattern>()
  const pending = plan(notes, requested)
  const width = 64
  for (let i = 0; i < pending.length; i += width) {
    const batch = pending.slice(i, i + width)
    const valid = await readEvidence(
      parent,
      scope,
      batch.map(({ note }) => note)
    )
    for (const [j, { key, note }] of batch.entries()) {
      if (!valid[j]) {
        // An unverifiable revision must not reactivate an older preference.
        runs.delete(key)
        continue
      }
      const current = runs.get(key)
      if (current?.rule === note.contentMd) current.ids.push(note.sourceTranscriptId)
      else
        runs.set(key, {
          projectId: note.projectId!,
          rule: note.contentMd,
          ids: [note.sourceTranscriptId]
        })
    }
  }
  return [...runs.values()].filter((p) => new Set(p.ids).size >= 2)
}

export function supports(q: Question, p: Pattern) {
  const ids = q.evidenceTranscriptIds
  return (
    q.proposedRuleMd === p.rule &&
    ids.length >= 2 &&
    new Set(ids).size === ids.length &&
    ids.every((id) => p.ids.includes(id))
  )
}

export function compact(lines: string[]) {
  let bytes = 0
  const result: string[] = []
  for (const line of lines) {
    if (result.length >= indexLimit.lines) break
    if (!line || /[\r\n\u2028\u2029]/u.test(line)) continue
    const cost = Buffer.byteLength(line) + (result.length ? 1 : 0)
    if (bytes + cost > indexLimit.bytes) continue
    result.push(line)
    bytes += cost
  }
  return result.join('\n')
}

export function approvedIndex(questions: Question[], active: Pattern[]) {
  const entries: string[] = []
  for (const q of questions) {
    if (q.status !== 'accepted') continue
    const verified = active.find((p) => supports(q, p))
    if (verified) entries.push('- [프로젝트 ' + verified.projectId + '] ' + verified.rule)
  }
  return compact(entries)
}
