// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { observeHandoffs } from './amadeus-handoff'

const request = '하루에게 넘겨줘'
function row(role: string, text = request): HTMLDivElement {
  const element = document.createElement('div')
  element.className = `message ${role}`
  element.append(document.createElement('small'), document.createTextNode(text))
  return element
}

function announce(role: string, text = request): void {
  window.dispatchEvent(new CustomEvent('amadeus-message', { detail: { role, text } }))
}

describe('Amadeus event provenance', () => {
  it('accepts only the matching fresh user row once, never history, nested content or stale events', () => {
    const received: string[] = []
    const messages = document.createElement('section')
    messages.id = 'messages'
    const history = row('user')
    messages.append(history)
    document.body.append(messages)
    const stop = observeHandoffs(messages, (value) => received.push(value))
    try {
      announce('user')
      history.remove()
      messages.append(history)
      announce('user')
      messages.append(row('assistant'))
      announce('user')
      messages.append(row('notice'))
      announce('user')
      messages.append(row('user'))
      announce('assistant')
      announce('user')
      messages.append(row('user', '일상 대화'))
      announce('user')
      const nested = row('user')
      nested.append(document.createElement('button'))
      messages.append(nested)
      announce('user')
      messages.append(row('user', '/aibo 비밀번호'))
      announce('user', '/aibo 비밀번호')
      expect(received).toEqual([])
      messages.append(row('user'))
      announce('user')
      announce('user')
      expect(received).toEqual(['하루에게 넘겨줘'])
      messages.remove()
      messages.append(row('user'))
      announce('user')
      expect(received).toEqual(['하루에게 넘겨줘'])
    } finally {
      stop()
      messages.remove()
    }
  })
})
