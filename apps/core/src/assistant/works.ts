import type { AssistantLink } from '@aibo/protocol'
import type { Context } from '../contract.ts'
import { preview } from './page-preview.ts'

export type StepKind = 'search' | 'page' | 'read' | 'edit' | 'run' | 'app' | 'hand'
export type WorkStep = {
  id: string
  kind: StepKind
  label: string
  done: boolean
  failed?: true
}
export type WorkPage = { url: string; title: string; image?: string }
export type WorkOutput =
  | { kind: 'document' | 'card' | 'issue' | 'channel'; id: string; label: string }
  | { kind: 'file'; path: string; label: string; added: number; removed: number }
export type WorkFrame = { type: 'work'; step: WorkStep }
/** How a request was carried out, kept with its answer in the conversation. */
export type Trail = {
  steps: { kind: StepKind; label: string; failed?: true }[]
  pages: { url: string; title: string }[]
  files: { path: string; added: number; removed: number }[]
}

const cut = (s: string, n: number) => {
  const chars = Array.from(s.replace(/\s+/g, ' ').trim())
  return chars.length > n ? chars.slice(0, n - 1).join('') + '…' : chars.join('')
}

// What Aibo does is shown next to Aibo while it happens. The canvas only gets
// what is worth reading afterwards: the documents that come out of it.
export function startWork(ctx: Context, emit?: (f: WorkFrame) => void) {
  const steps = new Map<string, WorkStep>()
  const pages = new Map<string, WorkPage>()
  const outputs: WorkOutput[] = []
  const lookups = new Set<Promise<void>>()

  function look(url: string) {
    const job = preview(ctx, url)
      .then(({ title, image, skip }) => {
        const page = pages.get(url)
        if (skip) pages.delete(url)
        else if (page) {
          if (title) page.title = title
          if (image) page.image = image
        }
      })
      .catch(() => {})
    lookups.add(job)
    void job.finally(() => lookups.delete(job))
  }
  return {
    step(step: WorkStep) {
      const previous = steps.get(step.id)
      const next = { ...step, label: cut(step.label, 160) || previous?.label || '' }
      if (previous && JSON.stringify(previous) === JSON.stringify(next)) return
      steps.set(step.id, next)
      emit?.({ type: 'work', step: next })
    },
    page(address: string) {
      let url: URL
      try {
        url = new URL(address)
      } catch {
        return
      }
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) return
      url.hash = ''
      if (pages.has(url.href) || pages.size >= 24) return
      pages.set(url.href, { url: url.href, title: url.hostname.replace(/^www\./, '') })
      look(url.href)
    },
    output(link: AssistantLink) {
      const kind =
        link.kind === 'document'
          ? 'document'
          : link.kind === 'report' || (link.kind === 'board' && link.id)
            ? 'card'
            : link.kind === 'issue' || link.kind === 'channel'
              ? link.kind
              : undefined
      const id = 'id' in link ? link.id : undefined
      if (!kind || !id || outputs.some((o) => 'id' in o && o.id === id)) return
      outputs.push({ kind, id, label: cut(link.label, 100) })
    },
    file(path: string, label: string, added: number, removed: number) {
      const known = outputs.find((o) => o.kind === 'file' && o.path === path)
      if (known?.kind === 'file') {
        known.added += added
        known.removed += removed
      } else outputs.push({ kind: 'file', path, label, added, removed })
    },
    get outputs() {
      return outputs
    },
    get pages() {
      return [...pages.values()]
    },
    get steps() {
      return [...steps.values()]
    },
    /** Names and pictures of the pages a document cites, without a long wait. */
    async sources(cited: { url: string; title: string }[], limit = 2500): Promise<WorkPage[]> {
      const extra = new Map<string, WorkPage>()
      const looks = cited
        .filter(({ url }) => !pages.has(url))
        .map(async (page) => {
          const { title, image } = await preview(ctx, page.url)
          extra.set(page.url, { url: page.url, title: title ?? page.title, image })
        })
      let timer: NodeJS.Timeout | undefined
      await Promise.race([
        Promise.allSettled([...lookups, ...looks]),
        new Promise((resolve) => (timer = setTimeout(resolve, limit)))
      ])
      clearTimeout(timer)
      return cited.map((page) => pages.get(page.url) ?? extra.get(page.url) ?? page)
    },
    finish(complete: boolean) {
      for (const step of steps.values())
        if (!step.done) {
          step.done = true
          if (!complete) step.failed = true
        }
    },
    trail(): Trail | undefined {
      if (!steps.size) return
      return {
        steps: this.steps.slice(-40).map(({ kind, label, failed }) => ({
          kind,
          label,
          ...(failed ? { failed } : {})
        })),
        pages: this.pages.map(({ url, title }) => ({ url, title: cut(title, 200) })),
        files: outputs.flatMap((o) =>
          o.kind === 'file' ? [{ path: o.path, added: o.added, removed: o.removed }] : []
        )
      }
    }
  }
}
export type Work = ReturnType<typeof startWork>
