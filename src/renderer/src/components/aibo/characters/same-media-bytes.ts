// A matching filename and size don't establish that the selected appearance is unchanged.
export async function sameMediaBytes(a: Blob, b: Blob, check?: () => void): Promise<boolean> {
  if (a.size !== b.size) {
    return false
  }
  const chunk = 1024 * 1024
  for (let start = 0; start < a.size; start += chunk) {
    const [left, right] = await Promise.all([
      a.slice(start, start + chunk).arrayBuffer(),
      b.slice(start, start + chunk).arrayBuffer()
    ])
    check?.()
    const before = new Uint8Array(left)
    const after = new Uint8Array(right)
    if (before.some((byte, i) => byte !== after[i])) {
      return false
    }
  }
  return true
}
