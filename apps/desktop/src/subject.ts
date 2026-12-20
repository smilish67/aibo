import { AssistantSubject } from '@aibo/protocol'
import type { RefChip, Section } from './shared'
import { sessionFollowUp } from '../../../packages/adapters/src/session-followup.ts'

// Capture only the id actually visible at submit. The opening URL can already
// be stale after changing an issue or a thread inside an existing global view.
// Modal editors, underlying tabs, other areas and embedded web pages are never read.
function currentSubject(
  input: string,
  section: Section | undefined,
  follow: boolean,
  together: boolean
): AssistantSubject | undefined {
  if (!follow && (input.length > 600 || (!together && /[\r\n]/u.test(input)))) return
  const request = input.trim().replace(/^(?:아이보|아마데우스|크리스)(?:야|아)?[,\s]+/u, '')
  const local =
    /(?:^|[\s,])(?:이거|이걸|이건|여기|지금\s*(?:열|보고|있는|이\s)|현재\s*|열어\s*둔|열려\s*있는|이\s*(?:채널|방|대화|스레드|논의|문서|페이지|캔버스|티켓|이슈|보고서|자료|글|내용|결과))|^지금\s*(?:뭘|뭐)/u.test(
      request
    )
  const heading =
    /(?:항목|부분|근거|[번째]|결론|위치)/u.test(request) &&
    /(?:보여|열어|찾아|짚어|가자|어디)/u.test(request)
  if (!local && !follow && !together && (!heading || section)) return
  const read = (kind: AssistantSubject['kind'], selector: string, attr: string) => {
    const element = document.querySelector<HTMLElement>(selector)
    if (!element?.getClientRects().length) return
    const grant =
      kind === 'thread' || kind === 'channel'
        ? { joinedAt: element.getAttribute('data-aibo-joined') }
        : {}
    const subject = AssistantSubject.safeParse({ kind, id: element.getAttribute(attr), ...grant })
    if (subject.success) return subject.data
  }
  if (section === 'issues')
    return read('issue', '.d-global .pl-detail[data-aibo-issue]', 'data-aibo-issue')
  if (section === 'channels') {
    const thread = document.querySelector('.d-global .aw-thread')
    if (thread && !/(?:채널|대화방|이\s*방)/u.test(request))
      return read('thread', '.d-global .aw-thread[data-aibo-thread]', 'data-aibo-thread')
    return read('channel', '.d-global [data-aibo-room]', 'data-aibo-room')
  }
  if (section) return
  const surface = '.d-desk:not([hidden]) .d-surface:not([hidden]) '
  return (
    read('report', surface + 'article[data-aibo-report]', 'data-aibo-report') ??
    (!follow && (local || together)
      ? read('document', surface + '.dp-shell[data-active-document]', 'data-active-document')
      : undefined)
  )
}

// Core accepts a single subject OR a list of board cards. Reports and
// documents have board identities. If the request uses both the open page
// and attachments, send them together, exactly once, in reading order.
export function questionTargets(
  body: string,
  section: Section | undefined,
  refs: RefChip[],
  anchor: string | undefined,
  project: boolean
): { ids: string[]; subject?: AssistantSubject } {
  if (!project) return { ids: [] }
  const follow = !section ? sessionFollowUp(body) : undefined
  const named =
    /(?:이|현재|지금|열어\s*둔|열린|보고\s*있는)\s*(?:이슈|티켓|채널|스레드|보고서|결과|문서|페이지|캔버스)/u.test(
      body
    )
  const together =
    !section &&
    refs.length > 0 &&
    !follow &&
    body.length <= 600 &&
    ((named && /보고서|결과|문서|페이지|캔버스/u.test(body)) ||
      /(?:이거|이것|여기)(?:랑|와|과|하고|에)/u.test(body)) &&
    /(?:비교|차이|함께|같이|첨부|대조|반영|합쳐|통합|파일|(?:보고서|문서|결과|페이지|이거|이것)(?:와|과|랑|하고))/u.test(
      body
    )
  const shown = currentSubject(body, section, !!follow, together)
  const report = follow && shown?.kind === 'report' ? shown.id : undefined
  const material = shown?.kind === 'report' || shown?.kind === 'document' ? shown.id : undefined
  const combine = material && refs.length > 0 && (together || (report && follow?.kind === 'resume'))
  if (!combine && shown && (!refs.length || named || report)) return { subject: shown, ids: [] }
  const hint = combine ? material : follow ? (report ?? anchor) : undefined
  const ids = refs.map((r) => r.id)
  return { ids: hint ? [...new Set([hint, ...ids])] : ids }
}
