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
  createRoot(document.querySelector('main')).render(
    createElement(ChannelsView, {
      workspaceId: workspace.id,
      userId: user.id,
      compact: true,
      client,
      onBoard() {
        throw new Error('Unexpected board action')
      }
    })
  )
}
void start()
