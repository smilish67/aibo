import '@aibo/words/test/page'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { AiboClient, ServerEvent } from '@aibo/protocol'
import { ChannelsView, IssuesView, SearchView } from '../src/index.ts'

const listeners = new Set<(event: ServerEvent) => void>()
const socket = new WebSocket('ws://' + location.host + '/test-events')
socket.onmessage = (e) => {
  const event = JSON.parse(e.data)
  listeners.forEach((fn) => fn(event))
}
const client: AiboClient = {
  async request<T>(path: string, init?: RequestInit) {
    if (init?.method === 'POST' && path.endsWith('/messages')) {
      // Sample the DOM at transport entry in this very submit stack, without a timer.
      document.body.dataset.optimistic = String(
        document.querySelectorAll('[data-delivery=sending]').length
      )
    }
    const response = await fetch(path, init)
    if (!response.ok) throw Error('Request failed')
    return response.json() as Promise<T>
  },
  send() {},
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
}
function Test() {
  const [kind, show] = useState('thread')
  const [focusId, focus] = useState<string>()
  const View = kind === 'thread' ? ChannelsView : kind === 'search' ? SearchView : IssuesView
  return (
    <>
      <nav>
        {['thread', 'issue', 'search'].map((k) => (
          <button
            key={k}
            onClick={() => {
              focus(undefined)
              show(k)
            }}
          >
            {k}
          </button>
        ))}
      </nav>
      <main>
        <View
          {...JSON.parse(document.body.dataset.props!)}
          client={client}
          focusId={focusId}
          compact={innerWidth < 500}
          onOpen={(type, id) => {
            focus(id)
            show(type)
          }}
          onBoard={() => {
            document.body.dataset.board = '1'
          }}
          onDelegate={() => {
            document.body.dataset.delegated = '1'
          }}
        />
      </main>
    </>
  )
}
createRoot(document.getElementById('app')!).render(<Test />)
