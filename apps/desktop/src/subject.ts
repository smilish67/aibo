import { AssistantSubject } from '@aibo/protocol'
import type { RefChip, Section } from './shared'

// Capture only the id actually visible at submit. The opening URL can already
// be stale after changing an issue or a thread inside an existing global view.
// Modal editors, underlying tabs, other areas and embedded web pages are never read.
function currentSubject(section: Section | undefined): AssistantSubject | undefined {
  // Presence of a subject is not an instruction to use it. Pass only
  // the visible identity. The configured brain decides its relevance.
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
    if (thread) return read('thread', '.d-global .aw-thread[data-aibo-thread]', 'data-aibo-thread')
    return read('channel', '.d-global [data-aibo-room]', 'data-aibo-room')
  }
  if (section) return
  const surface = '.d-desk:not([hidden]) .d-surface:not([hidden]) '
  return (
    read('report', surface + 'article[data-aibo-report]', 'data-aibo-report') ??
    read('document', surface + '.dp-shell[data-active-document]', 'data-active-document')
  )
}

// An open issue or conversation and selected files have distinct identities.
// Reports and documents are cards, so include them only once in reading order.
export function questionTargets(
  section: Section | undefined,
  refs: RefChip[],
  anchor: string | undefined,
  project: boolean
): { ids: string[]; subject?: AssistantSubject } {
  if (!project) return { ids: [] }
  const shown = currentSubject(section)
  const visible = shown?.kind === 'report' || shown?.kind === 'document' ? shown.id : undefined
  if (refs.length)
    return {
      ids: [...new Set([...(visible ? [visible] : []), ...refs.map((r) => r.id)])],
      ...(!visible && shown ? { subject: shown } : {})
    }
  if (shown) return { ids: [], subject: shown }
  return { ids: !section && anchor ? [anchor] : [] }
}
