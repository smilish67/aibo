import { createHmac, randomBytes } from 'node:crypto'
import { extname } from 'node:path'
import { copyNameCandidate } from '../../shared/file-import/import-copy-name'
import {
  ROOM_FILE_COUNT,
  ROOM_INBOX,
  ROOM_VERSION_LIMIT,
  type RoomFile,
  type RoomGroupMove,
  type RoomGroupPlan,
  type RoomGroupSuggestion,
  type RoomKind
} from '../../shared/workroom'
import { fileId, fileName, groupName, INVALID, STALE, version } from './model'
import type { RoomSession } from './storage'

type Args = Record<string, unknown>
const CHANGED = '정리할 파일이나 저장할 이름이 바뀌었어요. 변경 사항을 다시 확인해 주세요.'
const KEYWORDS: Array<[RegExp, string]> = [
  [
    /영수증|정산|결제내역|견적|세금계산서|거래명세|지출|청구서|예산|매출|매입|invoice|receipt|budget/i,
    '정산·회계'
  ],
  [/계약|협약|동의서|약정서|contract|agreement/i, '계약·협약'],
  [/회의|미팅|면담|간담회|meeting|minutes/i, '회의 기록'],
  [/캘린더|시간표|일정|행사표|schedule|calendar/i, '일정'],
  [/발표|강의안|세미나|slides|presentation/i, '발표 자료'],
  [/기획|제안|계획서|proposal/i, '기획·제안'],
  [/보고서|리포트|분석결과|report/i, '보고서'],
  [/이력서|지원서|자기소개서|resume/i, '채용'],
  [/스크린샷|화면\s*캡처|screenshot/i, '화면 캡처']
]
const BY_KIND: Record<RoomKind, string> = {
  text: '메모',
  table: '표와 데이터',
  image: '이미지',
  pdf: '문서',
  document: '문서',
  media: '음성·영상',
  other: '기타'
}
const BY_EXTENSION = new Map([
  ['pptx', '발표 자료'],
  ['ppt', '발표 자료'],
  ['xls', '표와 데이터'],
  ['json', '표와 데이터'],
  ['jsonl', '표와 데이터'],
  ['srt', '자막'],
  ['vtt', '자막'],
  ['doc', '문서'],
  ['zip', '압축 파일']
])
const generic =
  /^(?:최종(?:본)?|수정(?:본)?|완성(?:본)?|사본|초안|버전|최신|복사본|새 문서|새 메모|첨부(?:파일)?|임시|받은 파일|협업 결과|수신|발신|공지|중요|확정|보안|내부용|양식|동영상|사진|img|image|dscn?|mov|video|copy|draft|final|kakaotalk|pxl|v(?:er)?[0-9.]+)$/i
const useAsProject = (label: string) =>
  label.length <= 50 && /[\p{L}]/u.test(label) && !generic.test(label)
const fold = (value: string) => value.normalize('NFC').toLowerCase()

// Only the basename and its type participate in classification. No file bytes or paths are read.
function labels(file: RoomFile) {
  const name = file.name
    .slice(0, file.name.length - extname(file.name).length)
    .replace(/^(?:19|20)\d{2}[-._]?\d{2}[-._]?\d{2}[\s._-]+/, '')
  const tag = /^[\[【〔]([^\]】〕]{1,50})[\]】〕]/.exec(name)?.[1].trim() ?? ''
  const prefix = name.split(/[_–—\-·]| {2,}/, 1)[0].trim()
  return {
    name,
    tag: useAsProject(tag) ? tag : '',
    prefix:
      prefix !== name && useAsProject(prefix) && !KEYWORDS.some(([rule]) => rule.test(prefix))
        ? prefix
        : ''
  }
}

function references(input: unknown): Args[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > ROOM_FILE_COUNT)
    throw Error('정리할 파일을 선택해 주세요.')
  const ids = new Set<string>()
  return input.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error(INVALID)
    const id = fileId(item.id)
    if (ids.has(id)) throw Error('한 파일을 두 번 정리할 수 없어요.')
    ids.add(id)
    version(item.revision)
    return item as Args
  })
}

function sources(all: RoomFile[], refs: Args[]) {
  const lookup = new Map(all.map((file) => [file.id, file]))
  return refs.map((ref) => {
    const file = lookup.get(fileId(ref.id))
    if (!file || file.revision !== ref.revision) throw Error(STALE)
    return file
  })
}

export function suggestGroups(session: RoomSession, input: unknown): RoomGroupSuggestion[] {
  const all = session.list()
  const files =
    input === undefined
      ? all.filter((file) => file.group === ROOM_INBOX)
      : sources(all, references(input))
  const existing = new Map(
    all
      .filter((file) => file.group !== ROOM_INBOX && file.group !== '협업 결과')
      .map((file) => [fold(file.group), file.group])
  )
  const prefixes = new Map<string, { label: string; count: number }>()
  const entries = files.map((file) => {
    const words = labels(file)
    if (words.prefix) {
      const key = fold(words.prefix)
      const entry = prefixes.get(key) ?? { label: words.prefix, count: 0 }
      entry.count++
      prefixes.set(key, entry)
    }
    return { file, ...words }
  })
  return entries.map(({ file, name, tag, prefix }) => {
    const { id, revision, group, kind } = file
    const idea = (target: string, reason: string) => ({
      file: { id, revision, name: file.name, group, kind },
      suggested: existing.get(fold(target)) ?? target,
      reason
    })
    if (tag) return idea(tag, '파일명 앞의 프로젝트 표시')
    // Examine the longest matching project prefix before trying a general topic.
    const boundaries = Array.from(name.matchAll(/[\s._·–—\-()[\]【】]+/gu), (m) => m.index!)
    for (const end of [name.length, ...boundaries.reverse()]) {
      const match = existing.get(fold(name.slice(0, end)))
      if (match) return idea(match, '파일명과 기존 프로젝트가 일치해요')
    }
    const repeated = prefixes.get(fold(prefix))
    if (repeated && repeated.count > 1)
      return idea(repeated.label, repeated.count + '개 파일이 같은 이름으로 시작해요')
    for (const [rule, target] of KEYWORDS) {
      const matched = rule.exec(name)?.[0]
      if (matched) return idea(target, '파일명에 ‘' + matched + '’이 있어요')
    }
    return idea(
      BY_EXTENSION.get(file.extension) ?? BY_KIND[kind],
      file.extension ? file.extension.toUpperCase() + ' 형식' : '확장자가 없는 파일'
    )
  })
}

function project(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw Error('이동할 프로젝트 이름을 적어 주세요.')
  return groupName(value)
}

// Free all moving sources first, so exchanging two projects does not invent copy suffixes.
function reserveNames(all: RoomFile[], moving: RoomFile[]) {
  const movingIds = new Set(moving.map((file) => file.id))
  const folders = new Map<string, Set<string>>()
  const slots = (folder: string) => {
    if (!folders.has(folder)) folders.set(folder, new Set())
    return folders.get(folder)!
  }
  for (const file of all) if (!movingIds.has(file.id)) slots(file.group).add(fold(file.name))
  const next = new Map<string, number>()
  return (folder: string, name: string) => {
    const taken = slots(folder)
    let candidate = name
    if (taken.has(fold(name))) {
      const key = folder + '\0' + fold(name)
      let index = next.get(key) ?? 1
      do candidate = copyNameCandidate(name, index++)
      while (taken.has(fold(candidate)))
      next.set(key, index)
      if (fileName(candidate) !== candidate || extname(name) !== extname(candidate))
        throw Error('이름이 긴 파일이 겹쳐요. 먼저 파일 이름을 짧게 바꿔 주세요.')
    }
    taken.add(fold(candidate))
    return candidate
  }
}

function plan(all: RoomFile[], refs: Args[]): RoomGroupMove[] {
  const selected = sources(all, refs)
  const reserve = reserveNames(all, selected)
  return selected.map(({ id, revision, name, group }, index) => {
    const toGroup = project(refs[index].toGroup)
    if (group === toGroup) throw Error('현재 프로젝트와 다른 프로젝트를 선택해 주세요.')
    if (revision > ROOM_VERSION_LIMIT - 2)
      throw Error('버전 기록이 가득 찬 파일은 새 사본으로 저장해 주세요.')
    return { id, revision, name, group, toGroup, toName: reserve(toGroup, name) }
  })
}

/** Stateless receipts bind the preview, approval and undo to one character and exact revisions. */
export class Organization {
  private readonly key = randomBytes(32)
  private sign(owner: string, moves: RoomGroupMove[]): string {
    return createHmac('sha256', this.key)
      .update(JSON.stringify([owner, moves]))
      .digest('hex')
  }

  preview(session: RoomSession, owner: string, args: Args): RoomGroupPlan {
    const moves = plan(session.list(), references(args.files))
    return { moves, token: this.sign(owner, moves) }
  }

  apply(session: RoomSession, owner: string, args: Args, undo: boolean): RoomFile[] {
    if (args.confirmed !== true || typeof args.token !== 'string')
      throw Error('변경할 목록을 먼저 확인해 주세요.')
    const moves = references(args.moves).map((move) => ({
      id: fileId(move.id),
      revision: version(move.revision),
      name: fileName(move.name),
      group: project(move.group),
      toGroup: project(move.toGroup),
      toName: fileName(move.toName)
    }))
    if (args.token !== this.sign(owner, moves)) throw Error(CHANGED)
    const all = session.list()
    if (!undo) {
      const verified = plan(all, moves)
      if (args.token !== this.sign(owner, verified)) throw Error(CHANGED)
      return session.recordMoves(verified, false)
    }
    const reverse = moves.map(({ id, revision, name, group, toName, toGroup }) => ({
      id,
      revision: revision + 1,
      name: toName,
      group: toGroup,
      toName: name,
      toGroup: group
    }))
    const reserve = reserveNames(all, sources(all, reverse))
    if (reverse.some((move) => reserve(move.toGroup, move.toName) !== move.toName)) {
      throw Error('이전 위치에 같은 이름이 생겼어요. 각 파일의 버전에서 복원해 주세요.')
    }
    return session.recordMoves(reverse, true)
  }
}
