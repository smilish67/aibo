import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { scopeKey, scopePath } from './areas'
import { useReadRequests, type ReadRequest } from './read-access'
import type { AssistantLink, InstructionResult } from '@aibo/protocol'
import {
  Makings,
  ReplyReceipts,
  deliverSpeech,
  followCompanion,
  instructionLabel,
  observedRequest,
  post,
  progressFrame,
  projectPath,
  showSpeech,
  underWay,
  watchInstruction,
  workspacePath,
  type Delegation,
  type HandNow,
  type InstructionProgress,
  typedWords,
  type ShellProps,
  type WorkStep
} from '@aibo/client'
import { tr } from '@aibo/words'
import { visibleDestination } from './guidance'
import { inSight, inView } from './makings'
import { failure, localReview, type Attempt, type Lead, type RefChip } from './shared'
import { bounded, type Live, type Line } from './conversation'

export type AskFrame = Extract<InstructionProgress, { type: 'ask' }>
type Step = 'ask' | 'answered' | 'work' | 'hand'
/** What Aibo is doing right now, for the request it was last given. */
export type Doing = { id: string; steps: WorkStep[]; asks: AskFrame[]; hand?: HandNow }
export type Conversation = Live & { requests?: ReadRequest[]; doing?: Doing }
const stepping = (frame: InstructionProgress): frame is Extract<InstructionProgress, { type: Step }> =>
  ['ask', 'answered', 'work', 'hand'].includes(frame.type)

export function useConversation(
  props: ShellProps,
  notify: (s: string) => void,
  selected: (project: string) => string,
  begin: (id: string, leads?: boolean, handsOff?: boolean) => void,
  arrived: (id: string, project: string, area: string, text: string, links?: Lead[]) => void,
  /** `beside`: it has a line of its own beside Aibo. */
  progress: (
    id: string,
    event: Exclude<InstructionProgress, { type: 'speak' | 'read-access' | Step }> & { beside?: true },
    project: string,
    area: string
  ) => void,
  /** The links of an answer, with what this window knows of it. */
  withMissed: (id: string, links?: Lead[]) => Lead[]
) {
  const { client, network, projectId, workspace } = props
  const access = useReadRequests(props)
  /** The requests this page has sent and still hears from itself. */
  const sent = useRef(new Set<string>())
  const [doing, setDoing] = useState<Record<string, Doing>>({})
  const change = (p: string, id: string, update: (d: Doing) => Doing) =>
    setDoing((all) => (all[p]?.id === id ? { ...all, [p]: update(all[p]) } : all))
  function answer(p: string, request: string | undefined, ask: AskFrame, answer: string) {
    if (request) change(p, request, (d) => ({ ...d, asks: d.asks.filter((x) => x.id !== ask.id) }))
    else makings(p).settle(ask.id)
    return client.request(
      workspacePath(workspace.id) + '/assistant/asks/' + encodeURIComponent(ask.id),
      post({ answer })
    )
  }
  const desks = useRef(new Map<string, Makings>())
  /** What is made beside the talk in one conversation. */
  const makings = useCallback((slot: string) => {
    const known = desks.current.get(slot) ?? new Makings()
    desks.current.set(slot, known)
    return known
  }, [])
  useEffect(() => {
    client.inView = (project, area) => inView(scopeKey(project, area))
    return () => {
      client.inView = undefined
    }
  }, [client])
  // “Today” names what waits for an answer, wherever it was asked.
  const open = Object.values(doing).flatMap((d) => d.asks.map((ask) => ask.id))
  useEffect(() => {
    window.dispatchEvent(new Event('aibo:asks'))
  }, [open.join()])
  const [lines, set] = useState<Record<string, Line[]>>({})
  const [pending, mark] = useState<Record<string, number>>({})
  // Workspace-only turns must keep their original route when retried. Show them
  // above the first project's main conversation without copying them to its model.
  const [first, setFirst] = useState(projectId)
  useEffect(() => {
    setFirst((prior) => (projectId ? (prior ?? projectId) : null))
  }, [projectId])
  const failed = useSyncExternalStore(client.watch, () => client.failed)
  // A reply can precede its HTTP acknowledgement. Match opposite transports once,
  // preserving identical replies to independent requests in the same project.
  const recent = useRef(new ReplyReceipts())
  function append(p: string, item: Line) {
    set((all) => {
      const before = all[p] ?? []
      if (item.requestId && before.some((l) => l.requestId === item.requestId)) return all
      // A sentence that comes after the full reply stands in it already.
      if (item.turn && before.some((l) => l.requestId === item.turn)) return all
      const tail = before.at(-1)
      const duplicate = tail?.id.startsWith('speech/') && item.requestId && item.text === tail.text
      return { ...all, [p]: bounded([...(duplicate ? before.slice(0, -1) : before), item]) }
    })
  }
  function removeFailure(p: string, id: string) {
    set((all) => ({ ...all, [p]: (all[p] ?? []).filter((l) => l.retry?.id !== id) }))
  }
  function reply(
    p: string,
    text: string,
    source: 'http' | 'ws',
    anchorId?: string,
    links?: Lead[],
    requestId?: string
  ) {
    if (requestId) {
      access.finish(requestId)
      links = withMissed(requestId, links)
    }
    const { line, duplicate } = recent.current.receive(p, source, { requestId, text, anchorId })
    if (duplicate) {
      if (links?.length)
        set((all) => ({
          ...all,
          [p]: (all[p] ?? []).map((item) =>
            item.id === line && !item.links?.length ? { ...item, links } : item
          )
        }))
      return
    }
    if (requestId) {
      removeFailure(p, requestId)
      // The full reply contains every sentence already shown while speaking.
      set((all) => ({ ...all, [p]: (all[p] ?? []).filter((l) => l.turn !== requestId) }))
    }
    append(p, { text, anchorId, links, id: line, requestId })
  }
  useEffect(
    () =>
      client.subscribe((e) => {
        if (e.type === 'aibo:reply')
          reply(
            scopeKey(e.projectId, e.areaId ?? 'main'),
            e.text,
            'ws',
            e.anchorId,
            e.links,
            e.requestId
          )
      }),
    [client]
  )
  useEffect(
    () =>
      client.observeReplay(({ id, projectId, areaId, prompt }) => {
        const slot = scopeKey(projectId, areaId ?? 'main')
        sent.current.add(id)
        const detach = watchInstruction(id, (frame) => {
          if (frame.type === 'read-access') {
            set((all) => {
              const log = all[slot] ?? []
              if (log.some((line) => line.id === id)) return all
              return {
                ...all,
                [slot]: bounded([...log, { id, mine: true, text: instructionLabel(prompt) }])
              }
            })
            access.receive(slot, id, frame)
          } else if (frame.type === 'answered') access.settle(frame.id)
          else if (frame.type === 'release') access.finish(id)
        })
        return () => {
          sent.current.delete(id)
          detach()
          access.finish(id)
        }
      }),
    [client]
  )
  const step = (p: string, id: string, frame: Extract<InstructionProgress, { type: Step }>) =>
    change(p, id, (d) => {
      if (frame.type === 'ask')
        return { ...d, asks: [...d.asks.filter((x) => x.id !== frame.id), frame] }
      if (frame.type === 'answered') return { ...d, asks: d.asks.filter((x) => x.id !== frame.id) }
      if (frame.type === 'hand')
        return { ...d, hand: frame.on ? { title: frame.title, tabId: frame.tabId } : undefined }
      return { ...d, steps: [...d.steps.filter((x) => x.id !== frame.step.id), frame.step] }
    })
  const leave = (p: string, id: string) =>
    setDoing((all) => {
      if (all[p]?.id !== id) return all
      const { [p]: _, ...rest } = all
      return rest
    })
  const busy = (p: string, n: number) => mark((prev) => ({ ...prev, [p]: (prev[p] || 0) + n }))

  // There is one Aibo. What she is asked on a phone, or by this window before it was loaded anew,
  // shows here as well. It is spoken only where it was asked.
  const area = projectId ? selected(projectId) : 'main'
  const elsewhere = useRef<{ p: string; id: string }>(undefined)
  const over = useRef((_?: { id: string; text?: string; links?: AssistantLink[] }) => {})
  over.current = (result) => {
    const turn = elsewhere.current
    if (!turn || (result && result.id !== turn.id)) return
    elsewhere.current = undefined
    access.finish(turn.id)
    if (result?.text) reply(turn.p, result.text, 'ws', undefined, result.links, turn.id)
    leave(turn.p, turn.id)
    busy(turn.p, -1)
  }
  /** The last request that had the screen go to what is made for it. It goes there once. */
  const led = useRef<string>(undefined)
  /** Something about what is made beside the talk. */
  function beside(p: string, { id, event }: NonNullable<ReturnType<Makings['hear']>>) {
    const making = makings(p)
      .list()
      .find((one) => one.id === id)
    if (event?.type === 'read-access') access.receive(p, id, event)
    else if (event?.type === 'answered') access.settle(event.id)
    // A tab in the background is one they will find.
    else if (event?.type === 'tab' && 'quiet' in event && projectId) progress(id, event, projectId, area)
    if (!making || !underWay(making)) return access.finish(id)
    const target = making.card ?? (making.place && id)
    if (!projectId || !target || !making.mine || led.current === making.turn) return
    led.current = making.turn
    const link = { projectId, id: target, label: making.title }
    const reading = making.kind === 'document' && visibleDestination({ kind: 'document', ...link })
    if (reading || inSight(p, making)) return
    progress(
      making.turn,
      { type: 'show', link: { kind: 'board', ...link }, made: true, beside: true },
      projectId,
      area
    )
  }
  const overhear = useRef((_p: string, _frame: unknown) => {})
  overhear.current = (p, raw) => {
    const about = makings(p).hear(raw)
    if (about) return beside(p, about)
    const frame = raw as { type?: string; id: string; prompt?: string }
    if (frame.type === 'over') return over.current(frame)
    if (frame.type === 'turn') {
      const again = elsewhere.current?.id === frame.id
      if (!again) over.current()
      if (sent.current.has(frame.id)) return
      // What is still open is told again. What was answered while the line was down is not.
      if (again) access.finish(frame.id)
      setDoing((all) => ({ ...all, [p]: { id: frame.id, steps: [], asks: [] } }))
      if (again) return
      elsewhere.current = { p, id: frame.id }
      busy(p, 1)
      if (frame.prompt) append(p, { id: frame.id, mine: true, text: instructionLabel(frame.prompt) })
      return
    }
    const turn = elsewhere.current
    const event = progressFrame(raw)
    // What was made beside the talk goes back with the request that wanted it, which is long over.
    if (event.type === 'undo' && !turn && projectId) return progress(event.id, event, projectId, area)
    if (!turn) return
    if (event.type === 'speak') {
      append(p, { id: 'speech/' + event.speechId, text: event.text, turn: turn.id })
      showSpeech(client, p, event.text, event.original)
    } else if (event.type === 'read-access') access.receive(p, turn.id, event)
    else if (stepping(event)) {
      if (event.type === 'answered') access.settle(event.id)
      step(p, turn.id, event)
    }
    // What is in front of the person stays. A tab in the background is one they will find.
    else if (event.type === 'tab' && 'quiet' in event && projectId)
      progress(turn.id, event, projectId, area)
  }
  const guest = workspace.role === 'guest'
  // On a server every browser has a conversation of its own, in which nothing happens that was not
  // asked for here. So it is on the line only while something goes on, and at first to see whether
  // there was something before the page was loaded anew.
  const line = useRef(false)
  const rest = useRef(() => {})
  const [calls, call] = useState(0)
  useEffect(() => {
    if (!projectId || guest) return
    const p = scopeKey(projectId, area)
    const url = scopePath(projectPath(workspace.id, projectId) + '/companion/watch', area)
    const enough = () => {
      if (localReview || sent.current.size || elsewhere.current) return
      const goes = makings(p)
        .list()
        .some((making) => underWay(making) || making.news)
      if (!goes) hang()
    }
    rest.current = enough
    const stop = followCompanion(client, url, {
      hear: (frame) => {
        overhear.current(p, frame)
        if (['over', 'making'].includes((frame as { type: string }).type)) enough()
      },
      link: (up) => {
        makings(p).link(up)
        if (up) enough()
      },
      quiet: () => over.current()
    })
    const hang = () => {
      line.current = false
      stop()
    }
    line.current = true
    return () => {
      hang()
      over.current()
    }
  }, [client, workspace.id, projectId, area, guest, calls])

  async function ask(project: string, text: string, ids: string[] = [], attempt?: Attempt) {
    if (/^\s*\d{6}\s*$/.test(text)) {
      notify(tr('Enter the code on the card under “Today”.'))
      return true
    }
    const requestId = attempt?.id ?? crypto.randomUUID()
    const retryId = attempt?.retry ? requestId : undefined
    const subject = attempt?.subject
    const area = project ? selected(project) : 'main',
      p = scopeKey(project, area)
    const recovery = retryId && failed.find((item) => item.id === retryId)
    if (recovery && (recovery.projectId !== project || (recovery.areaId ?? 'main') !== area))
      return false
    begin(requestId, true, attempt?.handsOff)
    if (!retryId || (recovery && !lines[p]?.some((line) => line.id === retryId)))
      append(p, { id: requestId, mine: true, text: instructionLabel(text) })
    else if (!recovery) removeFailure(p, retryId)
    try {
      await converse(
        project,
        area,
        requestId,
        () =>
          recovery
            ? client.retryFailed(requestId)
            : client.instruct(
                project,
                text,
                ids,
                area === 'main' ? undefined : area,
                requestId,
                subject
              ),
        attempt?.delegation
      )
      return true
    } catch (e) {
      // A socket echo is already an acknowledgement even if HTTP was lost.
      const heard = recent.current.text(p, requestId)
      if (heard !== undefined) {
        arrived(requestId, project, area, heard)
        return true
      }
      if (recovery) return false // The local record remains available for another explicit attempt.
      append(p, {
        id: crypto.randomUUID(),
        error: true,
        text: failure(e),
        retry: { id: requestId, project, text, ids, subject, delegation: attempt?.delegation }
      })
      return false
    }
  }
  /** Lets Aibo speak up about something it looks after. Nobody asked, so nothing is shown as asked. */
  async function hear(project: string, area: string) {
    const requestId = crypto.randomUUID()
    const path = project
      ? scopePath(projectPath(workspace.id, project) + '/companion', area)
      : workspacePath(workspace.id) + '/companion'
    begin(requestId, false)
    await converse(project, area, requestId, () =>
      client.request<InstructionResult & { queued?: false }>(
        path,
        observedRequest(requestId, { action: 'news', id: requestId })
      )
    )
  }
  /** One request from the first step to the full reply, with everything Aibo says and does meanwhile. */
  async function converse(
    project: string,
    area: string,
    requestId: string,
    send: () => ReturnType<typeof client.instruct>,
    delegation?: Delegation
  ) {
    const p = scopeKey(project, area)
    setDoing((all) => ({ ...all, [p]: { id: requestId, steps: [], asks: [] } }))
    busy(p, 1)
    sent.current.add(requestId)
    if (!line.current) call((n) => n + 1)
    const unwatch = watchInstruction(
      requestId,
      (frame) => {
        if (frame.type === 'read-access') return access.receive(p, requestId, frame)
        if (frame.type === 'speak') {
          // A short final line is also part of the canonical HTTP/WS receipt.
          // Avoid announcing the very same subtitle twice.
          const marker = 'speech/' + frame.speechId
          append(p, { id: marker, text: frame.text, turn: requestId })
          if (frame.quiet) showSpeech(client, p, frame.text, frame.original)
          else
            deliverSpeech(
              client,
              workspace.id,
              project,
              area,
              p,
              frame.speechId,
              frame.text,
              frame.original
            )
        } else if (stepping(frame)) {
          if (frame.type === 'answered') access.settle(frame.id)
          step(p, requestId, frame)
        } else progress(requestId, frame, project, area)
      },
      delegation
    )
    try {
      const r = await send()
      if (r.queued) notify(tr('It is sent once the connection is back.'))
      else {
        reply(p, r.text, 'http', r.anchorId, r.links, r.id)
        arrived(requestId, project, area, r.text, r.links)
      }
    } finally {
      sent.current.delete(requestId)
      unwatch()
      access.finish(requestId)
      leave(p, requestId)
      progress(requestId, { type: 'release' }, project, area)
      busy(p, -1)
      rest.current()
    }
  }
  // Annotate the original question, or restore it if this tab reloaded before the rejection.
  // Keep recovery independent of both the live draft and the online retry-by-text path.
  const conversation = { ...lines }
  for (const { id, projectId, areaId, prompt, blockIds, status } of failed.toReversed()) {
    const p = scopeKey(projectId, areaId ?? 'main')
    const history = conversation[p] ?? []
    const reason =
      status === 409
        ? tr('It clashed with an earlier request. Check the result.')
        : status === 403
          ? tr('Check that you may ask for this in this project.')
          : tr("Couldn't send it. Check the connection and the project.")
    const item: Line = {
      id: 'failed/' + id,
      text: instructionLabel(prompt),
      error: true,
      recovery: {
        reason,
        online: network === 'online',
        retry: () => void ask(projectId, prompt, blockIds, { id, retry: true }),
        dismiss: () => {
          client.dismissFailed(id)
          set((all) => ({ ...all, [p]: (all[p] ?? []).filter((l) => l.id !== id) }))
        }
      }
    }
    conversation[p] = history.some((l) => l.id === id)
      ? history.map((l) => (l.id === id ? item : l))
      : [item, ...history]
  }
  // Clear only acknowledged rows from the captured slot. A new reply, failed
  // request or queued question arriving during DELETE still belongs on screen.
  const batches: Record<string, Conversation> = {}
  for (const [slot, items] of Object.entries(conversation)) {
    batches[slot] = {
      items,
      forget: (answered) => {
        for (const l of items) if (l.requestId) answered.add(l.requestId)
        const removed = new Set(
          items.filter((l) => !l.error && (!l.mine || answered.has(l.id))).map((l) => l.id)
        )
        set((all) => ({ ...all, [slot]: (all[slot] ?? []).filter((l) => !removed.has(l.id)) }))
      }
    }
  }
  if (first && conversation['']?.length) {
    batches[first] = { ...(batches[first] ?? { items: [] }), opening: conversation[''] }
  }
  for (const request of access.requests) {
    const slot = request.slot || first || ''
    const batch = (batches[slot] ??= { items: [] })
    batch.requests ??= []
    batch.requests.push(request)
  }
  for (const [key, value] of Object.entries(doing)) {
    const slot = key || first || ''
    ;(batches[slot] ??= { items: [] }).doing = value
  }
  return {
    lines: batches,
    first,
    ask,
    hear,
    makings,
    answer: (slot: string, request: string | undefined, frame: AskFrame, value: string) =>
      answer(!request || doing[slot]?.id === request ? slot : '', request, frame, value),
    pending:
      first && pending[''] ? { ...pending, [first]: (pending[first] ?? 0) + pending[''] } : pending
  }
}

// The text and its references move together. Only an untouched, empty slot
// can receive a failed send back. Other failures remain in the conversation.
type Draft = {
  text: string
  refs: RefChip[]
  sending?: { id: string; refs: RefChip[] }
  retryId?: string
}
type Drafts = Record<string, Draft>

// The canvas and the composer write to the same per-workspace store. Only
// the composer subscribes, so typing never re-renders the editor or tabs.
export function createDraftStore(account: string) {
  const typed = typedWords(account)
  let drafts: Drafts = Object.fromEntries(
    Object.entries(typed.read()).map(([slot, text]) => [slot, { text, refs: [] }])
  )
  const listeners = new Set<() => void>()
  return {
    snapshot: () => drafts,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    write(update: (current: Drafts) => Drafts) {
      const next = update(drafts)
      if (next === drafts) return
      drafts = next
      // Only the words. What is attached is chosen again. What came back into the bar was sent once
      // already, and loading the window anew is one way for it to come back.
      typed.keep(
        Object.fromEntries(Object.entries(drafts).map(([slot, d]) => [slot, d.retryId ? '' : d.text]))
      )
      for (const listener of listeners) listener()
    }
  }
}
