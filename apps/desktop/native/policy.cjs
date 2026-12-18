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
  return url?.split('#', 1)[0] === origin + '/'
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

module.exports = { coreOrigin, desktop, preview, microphone }
