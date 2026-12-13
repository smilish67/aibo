import { pluginFrameUrl } from '../plugins/frames/plugin-frame-guest'

export const ARTIFACT_PARTITION_PREFIX = 'aibo-artifact-'

export function artifactGuest(scope: string): { partition: string; url: string } {
  return {
    partition: ARTIFACT_PARTITION_PREFIX + scope,
    url: pluginFrameUrl(scope.slice(0, 16), 'app.html')
  }
}

export function artifactAttachKey(partition: string, src: string): string | undefined {
  const scope = partition.slice(ARTIFACT_PARTITION_PREFIX.length)
  if (!/^[a-f0-9]{64}$/.test(scope)) {
    return
  }
  const guest = artifactGuest(scope)
  return guest.partition === partition && src === guest.url ? scope.slice(0, 16) : undefined
}
