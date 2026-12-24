import { useEffect, useRef, useState } from 'react'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import type { Chat } from '../feed.ts'
import { base, useData, write } from '../shared.tsx'

/** Said with a message: Aibo may read this conversation for it, or it goes out without Aibo. */
export type Reading = 'once' | 'skip'
type Access = {
  provider: string | null
  binding: string
  controls: { channel: 'ask' | 'allow' | 'deny' }
}

/** Whether the person has to say first that a private conversation may go to a model, and to which. */
export function useReading({ p, room }: Chat, called: boolean) {
  const path = base(p) + '/assistant/read-access'
  const [version, again] = useState(0)
  const asks = called && room.kind !== 'public'
  const { data, error } = useData<Access>(p.client, asks ? path : undefined, version)
  return {
    /** Not known yet. */
    waiting: asks && !data && !error,
    provider: data?.controls.channel === 'ask' ? data.provider : null,
    async always() {
      try {
        await write(
          p.client,
          path,
          { binding: data!.binding, category: 'channel', policy: 'allow' },
          'PUT'
        )
        return true
      } catch {
        return false
      } finally {
        // It is another one now, or somebody changed it elsewhere.
        again((v) => v + 1)
      }
    }
  }
}

export function ReadQuestion({
  name,
  provider,
  always,
  send,
  close
}: {
  name: string
  provider: string
  always: () => Promise<boolean>
  send: (reading?: Reading) => void
  close: () => void
}) {
  const [state, set] = useState<'saving' | 'failed'>()
  const question = useRef<HTMLDivElement>(null)
  // The keyboard goes to the question and to none of its answers: a second Enter is no yes.
  useEffect(() => question.current?.focus(), [])
  async function allow() {
    if (state === 'saving') return
    set('saving')
    const saved = await always()
    // The message was changed in the meantime, or the question put away.
    if (!question.current) return
    if (saved) send()
    else set('failed')
  }
  return (
    <div
      ref={question}
      className="bz-ask"
      role="group"
      tabIndex={-1}
      aria-label={tr('Send {subject} to {provider}, only as much as needed?', {
        subject: name,
        provider
      })}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
    >
      <span>
        {rich('Send {subject} to {provider}, only as much as needed?', {
          subject: <b>{name}</b>,
          provider: <b>{provider}</b>
        })}
      </span>
      {state === 'failed' && (
        <span role="alert">{tr("Couldn't confirm your choice. Please choose again.")}</span>
      )}
      <div>
        <button onClick={() => send('once')}>{tr('Allow this once')}</button>
        <button aria-disabled={state === 'saving'} onClick={() => void allow()}>
          {tr('Always allow')}
        </button>
        <button onClick={() => send('skip')}>{tr('Send without Aibo')}</button>
      </div>
    </div>
  )
}
