// Tiny host for the shared compact surface. No mock channel data or transport.
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ChannelsView } from '@aibo/work-ui'
import { WorkspaceClient, request } from '@aibo/client'

async function start() {
  const { user } = await request('/api/auth/me')
  const [workspace] = await request('/api/workspaces')
  const client = new WorkspaceClient(workspace.id, user.id)
  client.start()
  const root = createRoot(document.querySelector('main'))
  let generation = 0
  window.focusEvents = []
  window.addEventListener('remount', () => {
    generation++
    render()
  })
  function render() {
    root.render(
      createElement(ChannelsView, {
        workspaceId: workspace.id,
        userId: user.id,
        compact: true,
        key: generation,
        focusId: new URL(location.href).searchParams.get('thread') ?? undefined,
        onFocusChange(id) {
          window.focusEvents.push(id ?? null)
          const url = new URL(location.href)
          if (id) url.searchParams.set('thread', id)
          else url.searchParams.delete('thread')
          history.replaceState(null, '', url)
          render()
        },
        onOpen() {
          throw new Error('Unexpected global navigation')
        },
        client,
        onBoard() {
          throw new Error('Unexpected board action')
        }
      })
    )
  }
  render()
}
void start()
