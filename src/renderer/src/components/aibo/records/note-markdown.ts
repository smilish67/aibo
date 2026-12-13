import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import { approvedKnowledge } from '../knowledge/model'
import type { Note, Source } from './model'

// Space-containing host paths cannot be delimited reliably. Omit the rest of that line.
const localPath =
  /(?:file:\/\/|(?<![a-z])[a-z]:[\\/]|\\\\|(?:~|\$HOME|%USERPROFILE%)[\\/]|(?<![\p{L}\p{N}./_-])\/(?:home|Users|root|private|Volumes|mnt|media|tmp|var|etc|opt|srv|run|storage)(?:\/|$)).*$/iu

function clean(value: string, source?: Source): string {
  if (source && value.trim() === source.title.trim()) {
    return ''
  }
  return value
    .split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/u)
    .map((line) =>
      line
        .replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ')
        .replace(localPath, ' …')
        .trim()
    )
    .join('\n')
    .trim()
}

// Only the exporter emits Markdown syntax. Keep user text literal even in headings and links.
function literal(text: string): string {
  return text
    .replace(/[!-\x2b\x2d:-@[-\x60{-~]/gu, (mark) => `&#${mark.charCodeAt(0)};`)
    .replace(/^([0-9]{1,9})\.(?=\s)/gmu, '$1&#46;')
    .replaceAll('\n', '  \n')
}

function selected(notes: readonly Note[], noteId: string, version: number) {
  if (!Number.isSafeInteger(version) || version < 1) {
    return
  }
  const matches = notes.filter((note) => note.id === noteId)
  const note = matches[0]
  const edition = note?.versions[version - 1]
  if (matches.length !== 1 || !edition) {
    return
  }

  // Reuse the same source-excerpt filtering as chat, stopping at the requested approval.
  const [entry] = approvedKnowledge([{ id: noteId, versions: note.versions.slice(0, version) }])
  if (!entry) {
    return
  }
  const title = clean(entry.title, edition.source).replace(/\s+/gu, ' ') || '출처 기록'
  const slug = Array.from(title.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '-'))
    .slice(0, 36)
    .join('')
    .replace(/^-|-$/gu, '')
  const hash = bytesToHex(sha256(utf8ToBytes(JSON.stringify([noteId, version, entry.approvedAt]))))
  const filename = `${slug || 'Arcadia'}-v${version}-${hash.slice(0, 20)}.md`
  return { entry, title, filename, edition }
}

export function noteMarkdown(
  notes: readonly Note[],
  noteId: string,
  version: number
): { filename: string; text: string } | undefined {
  const record = selected(notes, noteId, version)
  if (!record) {
    return
  }
  const { filename, title, edition, entry } = record
  const body = clean(entry.body, edition.source)
  const evidence = clean(entry.citation, edition.source)
  const sections = [`# ${literal(title)}`, `확정 ${version}판 · ${entry.approvedAt}`, literal(body)]
  if (evidence) {
    sections.push('## 근거', literal(evidence))
  }
  if (entry.omitted || edition.source || edition.directReply || edition.file) {
    sections.push('출처 원문과 첨부 파일은 포함하지 않았습니다.')
  }

  const references = new Set<string>()
  for (const link of edition.links ?? []) {
    if (link.noteId === noteId) {
      continue
    }
    const target = selected(notes, link.noteId, link.version)
    if (target) {
      const label = `${literal(target.title)} · ${link.version}판`
      references.add(`- [${label}](./${target.filename})`)
    }
  }
  if (references.size) {
    sections.push('## 연결한 기록', [...references].join('\n'))
  }
  return { filename, text: `${sections.filter(Boolean).join('\n\n')}\n` }
}
