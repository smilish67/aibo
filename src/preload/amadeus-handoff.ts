import { handoffRequest } from '../shared/aibo/companion-handoff'

function userText(row: Element, detail: unknown): string | undefined {
  if (
    !detail ||
    typeof detail !== 'object' ||
    !('role' in detail) ||
    detail.role !== 'user' ||
    !('text' in detail) ||
    typeof detail.text !== 'string' ||
    !row.matches('div.message.user:not([hidden])') ||
    row.classList.length !== 2 ||
    row.childNodes.length !== 2 ||
    row.firstChild?.nodeName !== 'SMALL' ||
    row.lastChild?.nodeType !== Node.TEXT_NODE ||
    row.lastChild.nodeValue !== detail.text
  ) {
    return
  }
  return handoffRequest(detail.text)
}

export function observeHandoffs(
  messages: HTMLElement,
  receive: (text: string) => void
): () => void {
  const known = new WeakSet<Node>(messages.children)
  function remember(changes: MutationRecord[]): void {
    for (const change of changes) {
      change.addedNodes.forEach((node) => known.add(node))
      change.removedNodes.forEach((node) => known.add(node))
    }
  }
  // Amadeus appends and dispatches synchronously for both speech and keyboard input.
  const observer = new MutationObserver(remember)
  observer.observe(messages, { childList: true })
  function inspect(event: Event): void {
    const changes = observer.takeRecords()
    const row = messages.lastElementChild
    const latest = changes.at(-1)
    const fresh =
      row &&
      !known.has(row) &&
      latest?.addedNodes.length === 1 &&
      latest.addedNodes[0] === row &&
      !changes.some((change) => [...change.removedNodes].includes(row))
    remember(changes)
    if (
      !fresh ||
      !messages.isConnected ||
      document.getElementById('messages') !== messages ||
      event.target !== event.currentTarget ||
      !(event instanceof CustomEvent)
    ) {
      return
    }
    const text = userText(row, event.detail)
    if (text) {
      receive(text)
    }
  }
  window.addEventListener('amadeus-message', inspect)
  return () => {
    window.removeEventListener('amadeus-message', inspect)
    observer.disconnect()
  }
}
