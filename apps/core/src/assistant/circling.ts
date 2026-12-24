/** So much has to be the same thing over and over, and so long it may be, in letters. A row of empty
 * lines in a form is shorter, and nothing that somebody wants to read looks like that. */
const span = 3000
const longest = 200

/** The length of what a text repeats from its beginning to its end, or of all of it. */
function period(text: string) {
  const border = new Uint16Array(text.length)
  for (let i = 1, k = 0; i < text.length; i++) {
    while (k && text[i] !== text[k]) k = border[k - 1]
    if (text[i] === text[k]) k++
    border[i] = k
  }
  return text.length - border[text.length - 1]
}

/** What stands before the circles. */
export function straight(text: string) {
  let at = text.length - span / 2
  const unit = period(text.slice(Math.max(at, 0)))
  if (at < 0 || unit > longest) return text
  while (at > 0 && text[at - 1] === text[at - 1 + unit]) at--
  return text.slice(0, at)
}

/** Once in a while a model says the same thing again and again and finds no end. Tells it from the
 * pieces that arrive. */
export function circling() {
  let last = ''
  let fresh = 0
  return (chunk: string) => {
    last = (last + chunk).slice(-span)
    fresh += chunk.length
    if (last.length < span || fresh < longest) return false
    fresh = 0
    return period(last) <= longest
  }
}
