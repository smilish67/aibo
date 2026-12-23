import { indexLimit } from '@aibo/protocol'
import { verifiedText, type Note, type Scope } from './files.ts'
import { readEvidence } from './reader.ts'

const sensitive =
  /(?:\p{Nd}[\s.-]*){6}|비밀번호|암호|인증\s*(?:번호|코드)|토큰|비밀키|api[ _-]?key|password|passphrase|otp\b|2fa\b|bearer\b|secret|token\b|authorization\b|cookie\s*[:=]|-----BEGIN|(?:sk|ghp|xox[baprs])[-_][\w-]+|[\w-]{32,}|:\/\/[^\s/]*@/iu
export function redact(text: string) {
  return text.includes('[가림]') || sensitive.test(text.normalize('NFKC')) ? '[민감한 내용 제외]' : text
}

// The model may nominate a topic. It cannot supply text for the candidate.
// Only check storage constraints here. Natural language is not a command grammar.
export function candidate(text: string) {
  const line = text.normalize('NFC').trim()
  if (
    !line ||
    line.length > 480 ||
    /[\p{C}\p{Zl}\p{Zp}`<>\[\]{}\\@]|:\/\//u.test(line) ||
    redact(line) !== line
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

// Old untagged notes form one conservative revision stream per project.
// Never reconstruct a subject by guessing from what the user said.
function subject(note: Note) {
  return note.id.startsWith('a1-') ? note.id.split('-')[1] : 'legacy'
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
    const key = JSON.stringify([n.projectId, subject(n)])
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
