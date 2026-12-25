import { useCallback, useEffect, useRef, useState } from 'react'
import { after } from './beat.ts'
import type { ShellProps } from './session.tsx'
import type { SpeechReceipt, useSpeech } from './speech.ts'
import { post, projectPath, workspacePath } from './transport.ts'

export type Spoken = {
  text: string
  original?: string
  /** It is only read here: another device says it aloud, or there is no voice at the moment. */
  silent?: boolean
}
type Speech = Spoken & { id: string; url: string }
type Player = (slot: string, line: Speech | Spoken) => boolean
const players = new WeakMap<ShellProps['client'], Player>()
function receipt(client: ShellProps['client'], line: Speech, r: SpeechReceipt) {
  const { state, playedMs, durationMs, heard } = r
  const heardCharacters = heard === undefined ? undefined : Array.from(heard).length
  void client.request(line.url, post({ state, playedMs, durationMs, heardCharacters })).catch(() => {})
}
export function deliverSpeech(
  client: ShellProps['client'],
  workspace: string,
  project: string,
  area: string,
  slot: string,
  id: string,
  text: string,
  original?: string
) {
  const url =
    (project ? projectPath(workspace, project) : workspacePath(workspace)) +
    '/playback/' +
    encodeURIComponent(id) +
    (area === 'main' ? '' : '?area=' + encodeURIComponent(area))
  const line = { id, text, original, url }
  if (!players.get(client)?.(slot, line)) receipt(client, line, { state: 'unavailable', playedMs: 0 })
}
/** The number of an issue stays in one piece at the end of a line. */
export const unbroken = (text: string) => text.replace(/\b([a-z][a-z\d]{0,9})-(\d)/gi, '$1\u2011$2')

/** What Aibo says somewhere else at this moment. Here it is only read. */
export function showSpeech(client: ShellProps['client'], slot: string, text: string, original?: string) {
  players.get(client)?.(slot, { text, original, silent: true })
}

const kept = new WeakMap<ShellProps['client'], { slot: string; text: string }>()
/** What Aibo said while another conversation was on screen. It is read once that one is. */
export function readThere(client: ShellProps['client'], slot: string, text: string) {
  if (!players.get(client)?.(slot, { text, silent: true })) kept.set(client, { slot, text })
}

const signs = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const
/** Calls back once somebody is at this screen. Whoever has gone for a while touches nothing. */
function whenThere(back: () => void) {
  const off = new AbortController()
  const here = () => {
    off.abort()
    back()
  }
  for (const sign of signs)
    window.addEventListener(sign, here, { capture: true, passive: true, signal: off.signal })
  return () => off.abort()
}

/** How long a line needs to be read when there is no voice to pace it. */
const reading = (text: string) => Math.min(9000, 1100 + Array.from(text).length * 75)

/** One line at a time, in order: the voice and its subtitle always match. */
export function usePerformance(
  client: ShellProps['client'],
  slot: string,
  handle: string | undefined,
  voice: boolean,
  audio: ReturnType<typeof useSpeech>
) {
  const current = useRef({ voice, handle })
  current.current = { voice, handle }
  const { speak, stop } = audio
  const [line, show] = useState<Spoken>()
  const [talking, talk] = useState(false)
  // With a voice or without: a page that has to start anew waits for it (transport.ts).
  useEffect(() => {
    document.documentElement.toggleAttribute('data-speaking', talking)
  }, [talking])
  const actions = useRef({ cancel: () => {}, say: (_: Spoken) => {} })
  useEffect(() => {
    const queue: (Speech | Spoken)[] = []
    let live = true
    let busy = false
    let turn = 0
    let wake = () => {}
    let keep = () => {}
    const report = (item: Speech | Spoken, r: SpeechReceipt) => {
      if ('url' in item) receipt(client, item, r)
    }
    const cancel = () => {
      turn++
      for (const item of queue.splice(0)) report(item, { state: 'interrupted', playedMs: 0, heard: '' })
      wake()
      stop()
    }
    async function play() {
      if (busy || !live) return
      busy = true
      keep()
      talk(true)
      while (queue.length && live) {
        const item = queue.shift()!
        const { voice, handle } = current.current
        const mine = turn
        let done = false
        const finish = (r: SpeechReceipt) => {
          if (done) return
          done = true
          report(item, r)
        }
        const { text, original } = item
        let silent = !voice || !handle || !!item.silent
        show({ text, original, silent })
        if (!silent)
          await speak({ handle: handle!, text: original ?? text, emotion: 'neutral' }, finish).catch(
            () => {
              silent = true
              show({ text, original, silent })
            }
          )
        if (silent) {
          finish({ state: 'unavailable', playedMs: 0 })
          if (mine === turn && live)
            await new Promise<void>((resolve) => {
              const cancel = after(reading(item.text), resolve)
              wake = () => {
                cancel()
                resolve()
              }
            })
        }
      }
      busy = false
      if (!live) return
      talk(false)
      // The last line stays until it could be read.
      keep = whenThere(() => {
        const fade = setTimeout(() => show(undefined), 7000)
        keep = () => clearTimeout(fade)
      })
    }
    const add = (item: Speech | Spoken) => {
      if (queue.length >= 60) return false
      queue.push(item)
      void play()
      return true
    }
    const receive: Player = (to, item) => to === slot && add(item)
    actions.current = { cancel, say: add }
    players.set(client, receive)
    const before = kept.get(client)
    if (before?.slot === slot) {
      kept.delete(client)
      add({ text: before.text, silent: true })
    }
    return () => {
      live = false
      keep()
      if (players.get(client) === receive) players.delete(client)
      cancel()
      show(undefined)
      talk(false)
    }
  }, [client, slot, handle, speak, stop])
  return {
    line,
    talking,
    interrupt: useCallback(() => actions.current.cancel(), []),
    /** The talk has moved on, so her last words go too. */
    clear: useCallback(() => {
      actions.current.cancel()
      show(undefined)
    }, []),
    say: useCallback((spoken: Spoken) => void actions.current.say(spoken), [])
  }
}
