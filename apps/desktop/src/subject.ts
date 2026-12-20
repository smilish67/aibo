import { AssistantSubject } from '@aibo/protocol'
import type { Section } from './shared'

// Capture only the id actually visible at submit. The opening URL can already
// be stale after changing an issue or a thread inside an existing global view.
// Modal editors, underlying tabs, other areas and embedded web pages are never read.
export function currentSubject(input: string, section?: Section): AssistantSubject | undefined {
  if (input.length > 600 || /[\r\n]/u.test(input)) return
  const request = input.trim().replace(/^(?:아이보|아마데우스|크리스)(?:야|아)?[,\s]+/u, '')
  const local =
    /(?:^|[\s,])(?:이거|이걸|이건|여기|지금\s*(?:열|보고|있는|이\s)|현재\s*|열어\s*둔|열려\s*있는|이\s*(?:채널|방|대화|스레드|논의|문서|페이지|캔버스|티켓|이슈|보고서|자료|글|내용|결과))|^지금\s*(?:뭘|뭐)/u.test(
      request
    )
  const heading =
    /(?:항목|부분|근거|[번째]|결론|위치)/u.test(request) &&
    /(?:보여|열어|찾아|짚어|가자|어디)/u.test(request)
  if (!local && (!heading || section)) return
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
    (local
      ? read('document', surface + '.dp-shell[data-active-document]', 'data-active-document')
      : undefined)
  )
}
