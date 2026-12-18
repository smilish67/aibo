// Only explicit web links may navigate, and only on user activation. Never
// resolve pasted paths against Aibo's authenticated URL or guess a host from
// a relative filename such as "notes.md".
export function webLink(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^https?:\/\/[^/\\\s]/i.test(value) ||
    /[\s\\\u0000-\u001f\u007f]/.test(value)
  )
    return ''
  try {
    const url = new URL(value)
    if (url.username || url.password || url.origin === location.origin) return ''
    return !value.endsWith('/') && url.href.endsWith('/') ? url.href.slice(0, -1) : url.href
  } catch {
    return ''
  }
}
