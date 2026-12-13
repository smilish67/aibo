import { session, type Session, type WebContents } from 'electron'
import { artifactAttachKey } from '../../shared/aibo/artifact-guest'
import { PLUGIN_FRAME_SCHEME } from '../../shared/plugins/frames/plugin-frame-guest'
import { applyPluginFrameSessionPolicies } from '../plugins/panels/guest-isolation/plugin-frame-session-policies'
import { installPluginFrameGuestPolicies } from '../plugins/panels/guest-isolation/plugin-frame-guest-policies'
import { artifactDocument } from './artifact-document'

const artifactSessions = new WeakMap<Session, string>()

async function closeNetwork(sess: Session): Promise<boolean> {
  const { startRefusingProxy } =
    await import('../plugins/panels/guest-isolation/plugin-frame-guest-sessions')
  const port = await startRefusingProxy()
  await sess.setProxy({
    mode: 'fixed_servers',
    proxyRules: `127.0.0.1:${port}`,
    proxyBypassRules: '<-loopback>'
  })
  await sess.closeAllConnections()
  return true
}

export function admitArtifactGuest(partition: string, src: string): boolean {
  const key = artifactAttachKey(partition, src)
  if (!key) {
    return false
  }
  try {
    const sess = session.fromPartition(partition, { cache: false })
    if (artifactSessions.has(sess)) {
      return artifactSessions.get(sess) === key
    }
    applyPluginFrameSessionPolicies(sess, key)
    const ready = closeNetwork(sess).catch(() => false)
    sess.protocol.handle(PLUGIN_FRAME_SCHEME, async (request) => {
      if (request.url !== src || request.method !== 'GET' || !(await ready)) {
        return new Response(null, { status: 403 })
      }
      return artifactDocument()
    })
    artifactSessions.set(sess, key)
    return true
  } catch {
    return false
  }
}

export function attachArtifactGuest(guest: WebContents, host: WebContents): boolean {
  const key = artifactSessions.get(guest.session)
  if (!key) {
    return false
  }
  installPluginFrameGuestPolicies(guest, key, host, () => undefined)
  guest.on('will-frame-navigate', (event) => event.preventDefault())
  return true
}
