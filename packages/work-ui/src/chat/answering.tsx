import { useLayoutEffect, useRef, useState } from 'react'
import { Square } from 'lucide-react'
import { tr } from '@aibo/words'
import { rich } from '@aibo/words/react'
import { roomMutation, type Chat, type Question, type Row } from '../feed.ts'
import { write } from '../shared.tsx'
import { useBuzz } from './context.ts'

const statusOf = (error: unknown) => (error as { status?: number }).status

// The keyboard stays with the message when what it was on goes away.
function useKeptFocus() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const part = ref.current!
    return () => {
      if (part.contains(document.activeElement))
        part.closest<HTMLElement>('[data-message-id]')?.focus({ preventScroll: true })
    }
  }, [])
  return ref
}

/** Below a message that calls Aibo, for as long as Aibo is at it. */
export function Answering({ chat, message }: { chat: Chat; message: Row }) {
  const [ended, end] = useState<string>()
  if (!message.answering) return null
  const { question } = message.answering
  return (
    <>
      <Line chat={chat} message={message} />
      {question && question.id !== ended && (
        <Asked
          key={question.id}
          chat={chat}
          message={message}
          question={question}
          ended={() => end(question.id)}
        />
      )}
    </>
  )
}

function Line({ chat, message }: { chat: Chat; message: Row }) {
  const { companionName } = useBuzz()
  const { mine, step, question } = message.answering!
  // The message as it was when the button was pressed. It rests until the message comes anew.
  const [pressed, press] = useState<Row>()
  const kept = useKeptFocus()
  const doing = question ? undefined : step
  function stop() {
    if (pressed === message) return
    press(message)
    const path = chat.path + '/messages/' + message.id + '/answer'
    void chat.w.run(() =>
      roomMutation(chat.p, chat.room, path, 'DELETE').then(undefined, (error) => {
        press(undefined)
        throw error
      })
    )
  }
  return (
    <div ref={kept} className="bz-answering">
      <span className="bz-dots" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      {/* Only this is read out by itself. A step changes too often for that. */}
      <span role="status">
        {companionName}
        <span className={doing && 'bz-unseen'}>
          {' · '}
          {question ? tr('is waiting for an answer') : tr('is answering')}
        </span>
      </span>
      {doing && (
        <span className="bz-step" title={doing}>
          · {doing}
        </span>
      )}
      {mine && (
        <button
          className="bz-stop"
          title={tr('Stop')}
          aria-label={tr('Stop')}
          aria-disabled={pressed === message}
          onClick={stop}
        >
          <Square />
        </button>
      )}
    </div>
  )
}

function Asked({
  chat,
  message,
  question,
  ended
}: {
  chat: Chat
  message: Row
  question: Question
  ended: () => void
}) {
  const [pressed, press] = useState<Row>()
  const [failed, fail] = useState(false)
  const [own, type] = useState('')
  const kept = useKeptFocus()
  const resting = pressed === message
  async function pass(route: 'asks' | 'read-access', data: object) {
    if (resting) return
    press(message)
    fail(false)
    try {
      await write(chat.p.client, chat.w.path + '/assistant/' + route + '/' + question.id, data)
    } catch (error) {
      if (statusOf(error) === 404) return ended()
      press(undefined)
      fail(true)
    }
  }
  const title =
    question.type === 'read-access'
      ? tr('Send {subject} to {provider}, only as much as needed?', {
          subject: question.subject,
          provider: question.provider
        })
      : question.kind === 'question' || question.title.endsWith('?')
        ? question.title
        : tr('{title}?', { title: question.title })
  const choices =
    question.type === 'read-access'
      ? [
          { label: tr('Allow this once'), press: () => pass('read-access', { decision: 'once' }) },
          { label: tr('Always allow'), press: () => pass('read-access', { decision: 'allow' }) },
          { label: tr('Not this time'), press: () => pass('read-access', { decision: 'skip' }) }
        ]
      : question.options.map(({ id, label }) => ({ label, press: () => pass('asks', { answer: id }) }))
  const Detail =
    question.type === 'ask' && question.code
      ? 'pre'
      : question.type === 'ask' && question.quote
        ? 'blockquote'
        : 'p'
  return (
    <div ref={kept} className="bz-ask" role="group" aria-label={title}>
      <span className="bz-ask-title">
        {question.type === 'read-access'
          ? rich('Send {subject} to {provider}, only as much as needed?', {
              subject: <b>{question.subject}</b>,
              provider: <b>{question.provider}</b>
            })
          : title}
      </span>
      {question.type === 'ask' && question.detail && <Detail>{question.detail}</Detail>}
      <div>
        {choices.map((choice) => (
          <button key={choice.label} aria-disabled={resting} onClick={() => void choice.press()}>
            {choice.label}
          </button>
        ))}
      </div>
      {question.type === 'ask' && question.kind === 'question' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (own.trim()) void pass('asks', { answer: own.trim() })
          }}
        >
          <input
            aria-label={tr('Write your own answer')}
            placeholder={tr('Write your own answer')}
            maxLength={500}
            value={own}
            onChange={(e) => type(e.target.value)}
          />
          <button aria-disabled={resting || !own.trim()}>{tr('Send')}</button>
        </form>
      )}
      {failed && <span role="alert">{tr("Couldn't confirm your choice. Please choose again.")}</span>}
    </div>
  )
}

/** Below an answer of Aibo, for the one who asked, as long as what it changed can be taken back. */
export function Undo({ chat, message }: { chat: Chat; message: Row }) {
  const [over, end] = useState<string>()
  const { undo } = message
  if (!undo || undo.id === over) return null
  return <WayBack key={undo.id} chat={chat} undo={undo} ended={() => end(undo.id)} />
}

function WayBack({
  chat,
  undo,
  ended
}: {
  chat: Chat
  undo: NonNullable<Row['undo']>
  ended: () => void
}) {
  const { notify } = useBuzz()
  const [running, run] = useState(false)
  const kept = useKeptFocus()
  async function takeBack() {
    if (running) return
    run(true)
    await chat.w.run(async () => {
      try {
        await chat.p.client.request(chat.w.path + '/assistant/undo/' + undo.id, { method: 'POST' })
      } catch (error) {
        if (statusOf(error) === 410) notify(tr("It can't be undone any more."))
        else if (statusOf(error) !== 409) throw error
        else if ((error as { code?: string }).code === 'undo_incomplete')
          notify(tr('Later changes were left as they are.'))
        // Nothing went back, and the button stays.
        else return notify(tr("This can't be undone right now."))
      }
      ended()
    })
    run(false)
  }
  return (
    <div ref={kept} className="bz-undo">
      <span>{undo.text}</span>
      <button aria-disabled={running} onClick={() => void takeBack()}>
        {tr('Undo')}
      </button>
    </div>
  )
}
