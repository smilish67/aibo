const loopback = 'http://127.0.0.1:4310'
const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const tailnet = new RegExp(
  '^https://' + label + '\\.' + label + '\\.ts\\.net(?::[1-9][0-9]{0,4})?/?$',
  'i'
)

function coreOrigin(value = loopback) {
  if (value === loopback || value === loopback + '/') return loopback
  if (tailnet.test(value) && URL.canParse(value)) return new URL(value).origin
  throw new Error('AIBO_CORE_ORIGIN 설정을 확인하세요.')
}

// The production renderer has a single entry point. Never host an API result,
// attachment, blob or a preview as an application document.
function desktop(url, origin) {
  const base = origin + '/'
  // Only the board anchor is inert. A fragment can itself be a channel link.
  if (url === base || url === base + '#board') return true
  if (typeof url !== 'string' || !url.startsWith(base + '?') || url.includes('#')) return false
  // The renderer can replace the history entry with an internal share URL.
  // Keep the same-origin shell eligible for microphone and window controls
  // without admitting other routes or OAuth callback parameters.
  const search = url.slice(base.length)
  if (search.startsWith('?&') || search.includes('&&') || search.endsWith('&')) return false
  const query = new URLSearchParams(search)
  const kind = ['issue', 'thread', 'channel', 'document'].filter((name) => query.has(name))
  if (kind.length !== 1) return false
  const required = ['workspace', kind[0]]
  if (kind[0] === 'channel' && query.has('channelScope')) {
    if (query.get('channelScope') !== 'all') return false
    required.push('channelScope')
  }
  if (kind[0] === 'document') {
    if (!['page', 'edgeless'].includes(query.get('mode'))) return false
    required.push('project', 'mode')
  }
  return (
    query.size === required.length &&
    required.every((key) => query.has(key) && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(query.get(key)))
  )
}

// A view Aibo built for the canvas. Core serves it with a policy of its own
// that takes away its origin and its network.
function view(url, origin) {
  return (
    typeof url === 'string' &&
    url.startsWith(origin + '/api/workspaces/') &&
    /^\/api\/workspaces\/[\w.:-]+\/projects\/[\w.:-]+\/views\/[\w.:-]+\/[1-9]\d*$/.test(
      url.slice(origin.length)
    )
  )
}

function preview(url, origin) {
  if (!URL.canParse(url)) return false
  const target = new URL(url)
  return (
    (target.protocol === 'https:' || target.protocol === 'http:') &&
    !target.username &&
    !target.password &&
    target.origin !== origin
  )
}

function microphone(origin, contents, permission, details, requestingOrigin) {
  if (
    permission !== 'media' ||
    !contents ||
    contents.isDestroyed() ||
    details.isMainFrame !== true ||
    !desktop(contents.getURL(), origin) ||
    !desktop(details.requestingUrl, origin) ||
    details.embeddingOrigin
  )
    return false
  for (const value of [requestingOrigin, details.securityOrigin]) {
    if (value !== undefined && value !== origin && value !== origin + '/') return false
  }
  // Electron uses the singular for a check and an array for an actual grant.
  return requestingOrigin !== undefined
    ? details.mediaType === 'audio'
    : details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio'
}

function canCopy(origin, contents, permission, details) {
  return (
    permission === 'clipboard-sanitized-write' &&
    !!origin &&
    !!contents &&
    !contents.isDestroyed() &&
    contents.isFocused() &&
    details.isMainFrame === true &&
    !details.embeddingOrigin &&
    desktop(contents.getURL(), origin) &&
    desktop(details.requestingUrl, origin)
  )
}

module.exports = { coreOrigin, desktop, view, preview, microphone, canCopy }
