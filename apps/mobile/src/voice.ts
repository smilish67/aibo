import { useCallback, useEffect, useRef, useState } from 'react'
import {
  enableAudio,
  engineSpeaks,
  post,
  speaking,
  useEars,
  usePerformance,
  useSpeech,
  type ShellProps,
  type Speaking
} from '@aibo/client'
import { tr } from '@aibo/words'
import { updated, useLatest } from './host'

type Health = { engine?: boolean; speaks?: boolean; workerSttReady?: boolean }
type AudioSession = { type: string }
const muteKey = 'aibo-muted'

/** The phone's own rules: talking is like a call. A typed word gets an answer that keeps quiet when
 * the phone is set to silent. */
function call(on: boolean) {
  const { audioSession } = navigator as Navigator & { audioSession?: AudioSession }
  if (audioSession)
    try {
      audioSession.type = on ? 'play-and-record' : 'auto'
    } catch {}
}

export function useVoice(
  props: ShellProps,
  root: string,
  slot: string,
  said: (text: string) => void,
  notify: (text: string) => void
) {
  const { client, workspace, character } = props
  const [style, setStyle] = useState(speaking)
  const [health, setHealth] = useState<Health>({})
  const [muted, mute] = useState(() => localStorage.getItem(muteKey) === '1')
  const look = useCallback(async () => {
    const [s, h] = await Promise.all([
      client.request<Speaking>(root + '/assistant/speaking').catch(() => undefined),
      client.request<Health>(root + '/voice/health').catch(() => undefined)
    ])
    if (s) setStyle(s)
    if (h) setHealth(h)
    return h
  }, [client, root])
  useEffect(() => void look(), [look, character?.id])
  const engine = useCallback(
    (action: 'connect' | 'prepare') =>
      client.request<{ connected?: boolean }>(root + '/voice/engine', post({ action })),
    [client, root]
  )
  // Her voice takes half a minute to load, and is put away when nobody has spoken for a while. So it
  // is on its way whenever the app is looked at.
  const { engine: installed } = health
  const own = engineSpeaks(style.language)
  useEffect(() => {
    if (!installed || !own || muted) return
    const wake = () => void (document.hidden || engine('prepare').catch(() => {}))
    wake()
    document.addEventListener('visibilitychange', wake)
    return () => document.removeEventListener('visibilitychange', wake)
  }, [installed, own, muted, engine])
  const audio = useSpeech(workspace.id)
  const performance = usePerformance(
    client,
    slot,
    character?.manifest.handle,
    !muted && health.speaks !== false,
    audio
  )
  // A touch anywhere lets her voice through, and lets the microphone go on. A finger that only
  // scrolled does not count, and a phone call or another app shuts the sound again. So every touch
  // is asked, and so is every return.
  useEffect(() => {
    const open = () => void (document.hidden || enableAudio().catch(() => {}))
    const moments = ['touchend', 'pointerup', 'click', 'visibilitychange']
    for (const moment of moments) window.addEventListener(moment, open)
    return () => {
      for (const moment of moments) window.removeEventListener(moment, open)
    }
  }, [])

  const talking = useRef(false)
  talking.current = audio.playing
  const words = useLatest(said)
  const ears = useEars(workspace.id, {
    talking: () => talking.current,
    heard: () => performance.interrupt(),
    place: slot,
    said: (text, place) => place === slot && words.current(text)
  })
  const { start, stop, state } = ears
  const listening = state !== 'off'
  // The phone does not fall asleep in the middle of a sentence, hers or the person's.
  const lively = listening || performance.talking
  useEffect(() => {
    if (!lively) return
    const lock = navigator.wakeLock?.request('screen').catch(() => undefined)
    return () => void lock?.then((held) => held?.release()).catch(() => {})
  }, [lively])
  // A call goes on while the phone is in hand. Put away, it waits, and goes on when it is back.
  const [held, hold] = useState(false)
  useEffect(() => {
    if (!listening) return
    const away = () => {
      if (!document.hidden) return
      stop()
      hold(true)
    }
    document.addEventListener('visibilitychange', away)
    return () => document.removeEventListener('visibilitychange', away)
  }, [listening, stop])
  useEffect(() => {
    if (!held) return
    const back = () => {
      if (document.hidden) return
      hold(false)
      call(true)
      void start()
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [held, start])

  async function microphone() {
    hold(false)
    if (listening) {
      stop()
      return call(false)
    }
    call(true)
    // The question for the microphone has to follow the touch directly.
    void start()
    if (health.workerSttReady) {
      if (health.engine) void engine('prepare').catch(() => {})
      return
    }
    const { connected } = await engine('connect').catch(() => ({ connected: false }))
    if (connected) await engine('prepare').catch(() => {})
    if ((await look())?.workerSttReady) return
    stop()
    call(false)
    notify(tr("The PC can't write down speech. Use the microphone on the keyboard."))
  }
  async function restyle(next: Speaking) {
    const before = style
    setStyle(next)
    try {
      await client.request(root + '/assistant/speaking', updated('PUT', next))
    } catch {
      setStyle(before)
      return notify(tr("Couldn't change it."))
    }
    if (next.language !== before.language) performance.interrupt()
  }
  return {
    audio,
    ears,
    health,
    listening,
    look,
    microphone,
    muted,
    performance,
    restyle,
    style,
    silence(next: boolean) {
      if (next) performance.interrupt()
      localStorage.setItem(muteKey, next ? '1' : '0')
      mute(next)
    }
  }
}
export type Voice = ReturnType<typeof useVoice>
