// Mask URI data before any provider sees it, including opaque schemes and
// malformed addresses. Navigation policy belongs to the browser, not here.
const address = /(?:(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:|\/\/|www\.)\S+/gi
const closing = new Map([
  ['“', '”'],
  ['"', '"'],
  ["'", "'"],
  ['<', '>'],
  ['(', ')'],
  ['`', '`']
])

export function addressesIn(input: string) {
  const addresses: string[] = []
  const masked = input.replace(address, (value, offset: number) => {
    // Preserve paired delimiters around a link without cutting a hostile
    // address at an embedded quote or angle bracket.
    const end = closing.get(input[offset - 1])
    const suffix = end && value.endsWith(end) ? end : ''
    // Ordinals follow occurrences, including duplicates. Hide overflow too.
    if (addresses.length >= 8) return '[URL]' + suffix
    addresses.push(value.slice(0, value.length - suffix.length))
    return '[URL ' + addresses.length + ']' + suffix
  })
  return { masked, addresses }
}
