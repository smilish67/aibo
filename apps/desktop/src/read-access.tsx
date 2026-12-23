import { ReadAccessSettings } from '@aibo/client'
import { useHost } from './shared'
import './read-access.css'

export { ReadPrompt, useReadRequests, type ReadRequest } from '@aibo/client'

export function ReadSettings() {
  const { client, workspace, deviceId } = useHost()
  return <ReadAccessSettings client={client} workspace={workspace} deviceId={deviceId} />
}
