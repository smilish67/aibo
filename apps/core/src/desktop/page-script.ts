/** What runs in a page of the project folder while somebody has it open. The page comes anew when its
 * files have changed, but not under somebody's hands, and what they had entered is there again: a
 * browser forgets it. `version` is where the page asks whether something has changed. */
export const pageScript = (version: string) => `const was = new URL(document.currentScript.src).search
const [kept, asked] = ['aibo:entered', 'aibo:asked']
const [field, part] = ['input, textarea, select', '[contenteditable]']
const entered = new Set()
/** What stood in a part of the page before somebody wrote there. */
const before = new WeakMap()
let last = 0
let held = false
const on = (names, hear) =>
  names.forEach((name) => addEventListener(name, hear, { capture: true, passive: true }))
on(['pointerdown', 'pointerup', 'keydown', 'input', 'wheel', 'dragover', 'drop'], () => (last = Date.now()))
// One long line is drawn, or something is carried from here to there, without another word.
on(['pointerdown', 'pointermove', 'pointerup', 'pointercancel'], (event) => (held = event.buttons > 0))
on(['beforeinput'], ({ target }) => {
  if (target.matches?.(part) && !before.has(target)) before.set(target, target.innerHTML)
})
on(['input'], ({ target }) => target.matches?.(field + ',' + part) && entered.add(target))

const what = (item) =>
  /^(checkbox|radio)$/.test(item.type) ? 'checked' : item.matches(field) ? 'value' : 'innerHTML'
const place = (item) =>
  item.id
    ? '#' + CSS.escape(item.id)
    : item.parentElement
      ? place(item.parentElement) + '>:nth-child(' + (1 + [...item.parentElement.children].indexOf(item)) + ')'
      : ':root'
const who = (item) =>
  [
    item.tagName,
    item.type,
    item.id || item.name || [item.placeholder, item.ariaLabel],
    what(item) === 'checked' && item.getAttribute('value')
  ].join()
/** The words that stand closest to it, such as those of its row. */
function near(item) {
  if (what(item) === 'innerHTML') return ''
  for (let up = item.labels?.[0] ?? item.parentElement; up; up = up.parentElement) {
    const words = up.textContent.trim()
    if (words) return words.slice(0, 200)
  }
}
const fields = () =>
  [...document.querySelectorAll(field + ',' + part)].map((item) => ({ item, who: who(item), near: near(item) }))
/** How far somebody had written there, in letters from the beginning. */
function reach(item) {
  const chosen = getSelection()
  if (!chosen.rangeCount || !item.contains(chosen.focusNode)) return
  const range = document.createRange()
  range.selectNodeContents(item)
  range.setEnd(chosen.focusNode, chosen.focusOffset)
  return range.toString().length
}
function goTo(item, letters) {
  const texts = document.createTreeWalker(item, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const { length } = texts.currentNode
    if (letters <= length) return getSelection().collapse(texts.currentNode, letters)
    letters -= length
  }
}

function keep() {
  const all = fields()
  const now = all.flatMap(({ item, who, near }) => {
    if (!entered.has(item)) return []
    const same = all.filter((one) => one.who === who)
    return {
      who,
      near,
      place: place(item),
      count: same.length,
      alone: same.filter((one) => one.near === near).length === 1,
      is: item[what(item)],
      before: before.get(item),
      at: item === document.activeElement && (item.matches(field) ? [item.selectionStart, item.selectionEnd] : reach(item))
    }
  })
  sessionStorage.setItem(kept, JSON.stringify(now))
}
/** Where it belongs in the page as it is now. In the wrong field it would be worse than lost. */
function belongs(row, all) {
  const same = all.filter((one) => one.who === row.who)
  const close = same.filter((one) => one.near === row.near)
  if (row.alone && close.length === 1) return close[0].item
  if (same.length !== row.count) return
  if (same.length === 1) return same[0].item
  const there = document.querySelector(row.place)
  return (close.length ? close : same).find(({ item }) => item === there)?.item
}
async function putBack() {
  let rest = JSON.parse(sessionStorage.getItem(kept) ?? '[]')
  sessionStorage.removeItem(kept)
  // A page may draw its fields a moment later.
  for (let i = 0; rest.length && i < 10; i++) {
    const all = fields()
    rest = rest.filter((row) => {
      const item = belongs(row, all)
      if (!item) return true
      const kind = what(item)
      if (kind === 'innerHTML' && item.innerHTML !== row.is) {
        // Something else stands there by now, which is newer than what they wrote in.
        if (item.innerHTML !== row.before) return
        before.set(item, row.before)
      }
      if (row.at !== false) item.focus({ preventScroll: true })
      if (item[kind] !== row.is) {
        if (kind === 'innerHTML') item.innerHTML = row.is
        else Object.getOwnPropertyDescriptor(item.constructor.prototype, kind).set.call(item, row.is)
        item.dispatchEvent(new Event('input', { bubbles: true }))
        // What somebody was still typing is not to be taken for finished.
        if (kind === 'checked' || item.matches('select')) item.dispatchEvent(new Event('change', { bubbles: true }))
      }
      if (typeof row.at === 'number') goTo(item, row.at)
      else if (row.at && row.at[0] !== null) item.setSelectionRange(...row.at)
    })
    await new Promise((done) => setTimeout(done, 200))
  }
}
addEventListener('load', putBack)

const busy = () =>
  document.hidden ||
  held ||
  Date.now() - last < 3000 ||
  // A password and a chosen file cannot be put back, so the page waits until they are through.
  [...entered].some((item) => item.isConnected && /^(password|file)$/.test(item.type) && item.value)
setInterval(async () => {
  if (busy()) return
  const now = await fetch('${version}').then((r) => r.ok && r.text(), () => '')
  // They may have begun again while it was asked.
  if (!now || '?' + now === was || busy()) return
  // A page that keeps itself, so that it works without a network, may well come back as it was.
  if (sessionStorage.getItem(asked) === was + now) return
  sessionStorage.setItem(asked, was + now)
  keep()
  location.reload()
}, 1000)
`
