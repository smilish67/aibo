import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  deliverSpeech,
  followCompanion,
  Makings,
  observedRequest,
  post,
  progressFrame,
  projectPath,
  RequestError,
  underWay,
  watchInstruction,
  workspacePath,
  type HandNow,
  type InstructionProgress,
  type Making,
  type ShellProps,
  type Spoken,
  type WorkStep
} from '@aibo/client'
import type { AssistantLink, InstructionResult } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { failure, useLatest, type Subject } from './host'

export type Ask = Extract<InstructionProgress, { type: 'ask' }>
export type Reading = Extract<InstructionProgress, { type: 'read-access' }>
export type Turn = {
  id: string
  prompt: string
  /** Asked here. What was asked at the PC is spoken there, and only read here. */
  mine: boolean
  /** On its way to the PC. */
  sending?: boolean
  steps: WorkStep[]
  asks: Ask[]
  /** The page she has in hand on the PC. */
  hand?: HandNow
}
export type Answer = {
  id: string
  prompt: string
  text: string
  links: AssistantLink[]
  failed?: string
}
type Unsent = { id: string; text: string; subject?: Subject; at: number }
type Over = { id: string; text?: string; links?: AssistantLink[]; failed?: string }
type Frame = { type: string; id?: string; prompt?: string; mine?: boolean; at?: string } & Over
/** How something that was made ended. The line says it once, and then knows it no more. */
export type Ended = Pick<Making, 'id' | 'title' | 'kind' | 'state' | 'card' | 'links'>
type Saved = { id: string; restricted?: boolean; text?: string; links?: AssistantLink[] }
type On = {
  /** Something said that is only read here. */
  quiet: (line: Spoken) => void
  /** `awaited`: they had asked to see it as soon as it is there. */
  show: (link: AssistantLink, awaited?: boolean) => void
  undo: (change: { id: string; text: string }) => void
  reading: (turn: string, frame: Reading) => void
  /** A question that needs no answer any more. */
  answered: (id: string) => void
  released: (turn: string) => void
  changed: (at: string) => void
  notify: (text: string) => void
}
/** Aibo does her work on the PC. The phone tells her something, and watches what comes of it: it may
 * sleep, lose the line and come back, and finds her where she is. */
export function useTalk(props: ShellProps, slot: string, on: On) {
  const { client, workspace, projectId, deviceId } = props
  const path = projectId ? projectPath(workspace.id, projectId) : ''
  const [turn, setTurn] = useState<Turn>()
  const [answer, setAnswer] = useState<Answer>()
  const [linked, link] = useState(false)
  const [unsent, keep] = useState<Unsent>()
  const latest = useLatest(on)
  // What she makes beside the talk, in the project on screen.
  const makings = useMemo(() => new Makings(), [path])
  const made = useSyncExternalStore(makings.watch, makings.list)
  const ends = useRef(new Map<string, Ended>())
  const now = useRef<Turn>(undefined)
  const change = useCallback((id: string | undefined, next: (turn: Turn) => Turn | undefined) => {
    const turn = now.current
    if (!turn || (id && turn.id !== id)) return
    now.current = next(turn)
    setTurn(now.current)
  }, [])
  const begin = useCallback((turn: Turn) => {
    now.current = turn
    setTurn(turn)
    setAnswer(undefined)
  }, [])
  const finish = useCallback(({ id, text, links, failed }: Over) => {
    const turn = now.current
    if (turn?.id !== id) return
    latest.current.released(id)
    now.current = undefined
    setTurn(undefined)
    if (failed === 'stopped') return
    setAnswer({ id, prompt: turn.prompt, text: text ?? '', links: links ?? [], failed })
  }, [])
  /** Something about what is made beside the talk. */
  const beside = useCallback(
    ({ id, event }: NonNullable<ReturnType<Makings['hear']>>) => {
      const making = makings.list().find((one) => one.id === id)
      if (!making || !underWay(making)) latest.current.released(id)
      else if (event?.type === 'read-access') latest.current.reading(id, event)
      if (event?.type === 'answered') latest.current.answered(event.id)
    },
    [makings]
  )
  const hear = useCallback(
    (raw: unknown) => {
      const about = makings.hear(raw)
      const frame = raw as Frame & { making?: Ended }
      if (frame?.type === 'making') {
        const it = frame.making!
        if (underWay(it)) ends.current.delete(it.id)
        else ends.current.set(it.id, it)
      }
      if (about) return beside(about)
      if (frame?.type === 'changed') return latest.current.changed(String(frame.at))
      if (frame?.type === 'over') return finish(frame)
      if (frame?.type === 'turn') {
        const { id = '', prompt = '', mine = false } = frame
        const known = now.current?.id === id ? now.current : undefined
        // What is still open is told again. What was answered while the line was down is not.
        if (now.current) latest.current.released(now.current.id)
        return begin({ id, prompt, mine: mine || !!known?.mine, steps: [], asks: [] })
      }
      const event = progressFrame(raw)
      const { mine, id = '' } = now.current ?? {}
      if (event.type === 'speak') {
        if (mine && !event.quiet && projectId)
          deliverSpeech(
            client,
            workspace.id,
            projectId,
            'main',
            slot,
            event.speechId,
            event.text,
            event.original
          )
        else latest.current.quiet({ text: event.text, original: event.original, silent: true })
      } else if (event.type === 'work')
        change(undefined, (t) => ({
          ...t,
          steps: [...t.steps.filter((s) => s.id !== event.step.id), event.step]
        }))
      else if (event.type === 'ask')
        change(undefined, (t) => ({ ...t, asks: [...t.asks.filter((a) => a.id !== event.id), event] }))
      else if (event.type === 'hand')
        change(undefined, (t) => ({
          ...t,
          hand: event.on ? { title: event.title, tabId: event.tabId } : undefined
        }))
      else if (event.type === 'answered') {
        latest.current.answered(event.id)
        change(undefined, (t) => ({ ...t, asks: t.asks.filter((a) => a.id !== event.id) }))
      } else if (event.type === 'read-access') id && latest.current.reading(id, event)
      // What is made for this phone may be laid down when its request is long over.
      else if (event.type === 'undo')
        (mine || makings.list().some((one) => one.mine)) && latest.current.undo(event)
      else if (event.type === 'show') mine && latest.current.show(event.link, event.awaited)
    },
    [client, workspace.id, projectId, slot, begin, change, finish, makings, beside]
  )

  /** The line broke while she was at it. Her answer is kept on the PC. */
  const recover = useCallback(async () => {
    const turn = now.current
    if (!turn || turn.sending) return
    for (const wait of [0, 2500]) {
      if (wait) await new Promise((next) => setTimeout(next, wait))
      if (now.current !== turn) return
      const saved = await client
        .request<Saved[]>(path + '/conversation', { headers: { 'X-Aibo-Device': deviceId } })
        .catch(() => undefined)
      if (!saved) return
      const found = saved.find((t) => t.id === turn.id)
      if (!found) continue
      const { text = '', links } = found
      if (text) latest.current.quiet({ text: text.split('\n', 1)[0]!.slice(0, 300), silent: true })
      return finish({ id: turn.id, text, links })
    }
    finish({ id: turn.id, failed: 'lost' })
  }, [client, path, deviceId, finish])

  useEffect(() => {
    if (!path) return
    return followCompanion(client, path + '/companion/watch', {
      hear,
      link(up) {
        makings.link(up)
        link(up)
        // The first word should not wait for a process to start.
        if (up) void client.request(path + '/companion', post({ action: 'warm' })).catch(() => {})
      },
      quiet: () => void recover()
    })
  }, [client, path, hear, recover, makings])
  // Another project has its own conversation. What was asked there waits under “Today”.
  useEffect(
    () => () => {
      if (now.current) latest.current.released(now.current.id)
      for (const { id } of makings.list()) latest.current.released(id)
      now.current = undefined
      setTurn(undefined)
      setAnswer(undefined)
      keep(undefined)
    },
    [path, makings]
  )
  // The socket brings the answer too, should the other line be down.
  useEffect(
    () =>
      client.subscribe((e) => {
        if (e.type === 'aibo:reply' && e.requestId && !linked && e.projectId === projectId)
          finish({ id: e.requestId, text: e.text, links: e.links })
      }),
    [client, linked, projectId, finish]
  )

  const reply = useCallback(
    async (ask: Pick<Ask, 'id'>, value: string) => {
      change(undefined, (t) => ({ ...t, asks: t.asks.filter((a) => a.id !== ask.id) }))
      makings.settle(ask.id)
      await client.request(
        workspacePath(workspace.id) + '/assistant/asks/' + encodeURIComponent(ask.id),
        post({ answer: value })
      )
    },
    [client, workspace.id, change, makings]
  )
  const send = useCallback(
    async ({ id, text, subject, at }: Unsent) => {
      keep(undefined)
      begin({ id, prompt: text, mine: true, sending: true, steps: [], asks: [] })
      const said = {
        id,
        prompt: text,
        blockIds: subject?.ids ?? [],
        ...(subject?.subject ? { subject: subject.subject } : {})
      }
      try {
        await client
          .request(path + '/companion', post({ action: 'say', ...said }))
          .catch(async (error) => {
            if (!(error instanceof RequestError) || error.code !== 'no_companion') throw error
            // A hosted server answers on the line of the request itself.
            const leave = watchInstruction(id, hear)
            try {
              const result = await client.request<InstructionResult>(
                path + '/instructions',
                observedRequest(id, { ...said, projectId })
              )
              finish(result)
            } finally {
              leave()
            }
          })
        change(id, (t) => ({ ...t, sending: false }))
      } catch (error) {
        change(id, () => undefined)
        const lost = !(error instanceof RequestError) || error.status >= 500
        if (lost) keep({ id, text, subject, at })
        else latest.current.notify(failure(error))
      }
    },
    [client, path, projectId, begin, change, finish, hear]
  )
  // Said without a connection, it goes out by itself once there is one again.
  const waiting = useLatest(unsent)
  useEffect(() => {
    const item = waiting.current
    if (linked && item && Date.now() - item.at < 10 * 60000) void send(item)
  }, [linked, send])

  const say = useCallback(
    (words: string, subject?: Subject) => {
      const text = words.trim()
      if (!text || !path) return
      if (/^\d{6}$/.test(text))
        return latest.current.notify(tr('Enter the code on the card under “Today”.'))
      // A waiting question takes the next words as its answer.
      const question = now.current?.asks[0]
      if (question?.kind === 'question') {
        const choice = question.options.find((o) => o.label === text)?.id ?? text
        return void reply(question, choice).catch((e) => latest.current.notify(failure(e)))
      }
      void send({ id: crypto.randomUUID(), text, subject, at: Date.now() })
    },
    [path, reply, send]
  )
  // Whoever makes something asks and takes things in hand as she does. Her own come first.
  const asks = turn?.asks.length ? turn.asks : (made.find((one) => one.asks.length)?.asks ?? [])
  return {
    turn,
    asks,
    hand: turn?.hand ?? made.find((one) => one.hand)?.hand,
    made,
    ended: (id: string) => ends.current.get(id),
    answer,
    linked,
    unsent,
    say,
    reply,
    resend: () => unsent && void send(unsent),
    forget: () => {
      keep(undefined)
      setAnswer(undefined)
    },
    stop() {
      void client.request(path + '/companion', post({ action: 'stop' })).catch(() => {})
    },
    /** Only this one of the things that are being made. */
    stopOne(id: string) {
      void client.request(path + '/companion', post({ action: 'stop', id })).catch(() => {})
    }
  }
}
export type Talk = ReturnType<typeof useTalk>
