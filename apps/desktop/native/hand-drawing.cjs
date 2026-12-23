// Aibo's hand as the person sees it: the pointer with her name, the frame around what she is about to
// use and the light along the edge while she works. In a web page it is drawn above everything the
// page can put on top, and out of reach for its scripts and styles. So it is there wherever the page
// is shown: in its tab, on the canvas, on a phone. Above another program it has a clear window of
// its own (over.cjs). Its colour is hers alone, a shade deeper than elsewhere: most pages are white.
/** Runs inside the page, so it may use nothing from out here. */
function drawing() {
  if (globalThis.aiboHand?.host.isConnected) return
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.popover = 'manual'
  const rules = {
    all: 'initial',
    display: 'block',
    position: 'fixed',
    inset: '0',
    width: '100vw',
    height: '100vh',
    margin: '0',
    padding: '0',
    border: '0',
    overflow: 'hidden',
    background: 'none',
    'pointer-events': 'none',
    'z-index': '2147483647'
  }
  for (const [name, value] of Object.entries(rules)) host.style.setProperty(name, value, 'important')
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(`
    * { box-sizing: border-box; pointer-events: none }
    .glow { position: absolute; inset: 0; opacity: 0; transition: opacity .35s;
      box-shadow: inset 0 0 0 2px #f08a6cd9, inset 0 0 30px #f9a68c4d }
    .ring { position: absolute; border-radius: 8px; opacity: 0;
      box-shadow: 0 0 0 2px #e8694a, 0 0 0 3px #fff9, 0 0 0 7px #f9a68c4d; transition: opacity .2s }
    .hand { position: absolute; left: 0; top: 0; opacity: 0;
      transition: translate var(--way, .28s) cubic-bezier(.22, .8, .24, 1), opacity .2s }
    .hand svg { display: block; width: 23px; height: 23px; margin: -2px 0 0 -3px; overflow: visible;
      filter: drop-shadow(0 2px 5px #0009); transition: scale .12s; transform-origin: 3px 2px }
    .hand[data-down] svg { scale: .8 }
    .tag { position: absolute; left: 17px; top: 19px; padding: 3px 8px 3.5px; border-radius: 9px;
      font: 600 11.5px/1.25 system-ui, 'Malgun Gothic', sans-serif; white-space: nowrap; color: #2b130b;
      background: #f9a68c; box-shadow: 0 2px 8px #0007 }
    .tag:empty { display: none }
    .hand[data-left] .tag { left: auto; right: 6px }
    .hand[data-up] .tag { top: -22px }
    .wave { position: absolute; width: 38px; height: 38px; margin: -19px; border-radius: 50%;
      border: 2px solid #e8694a; animation: wave .5s ease-out forwards }
    @keyframes wave { from { scale: .2; opacity: 1 } to { scale: 1.15; opacity: 0 } }
    @media (prefers-reduced-motion: reduce) { .hand { --way: 0s !important } .wave { display: none } }
  `)
  root.adoptedStyleSheets = [sheet]
  const part = (name) => {
    const el = document.createElement('div')
    el.className = name
    root.append(el)
    return el
  }
  const glow = part('glow')
  const ring = part('ring')
  const hand = part('hand')
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', 'M4 2.6 20.2 10.9 13 13.1 9.8 20.4Z')
  path.setAttribute('fill', '#e8694a')
  path.setAttribute('stroke', '#fff')
  path.setAttribute('stroke-width', '1.7')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  const tag = document.createElement('div')
  tag.className = 'tag'
  hand.append(svg, tag)
  globalThis.aiboHand = {
    host,
    draw({ name, on, at, slow, ring: box, down, wave }) {
      if (!host.isConnected) document.documentElement.append(host)
      // A dialog or a menu that came later lies above it until it is shown again.
      if (host.matches(':popover-open')) host.hidePopover()
      host.showPopover()
      if (name !== undefined) tag.textContent = name
      if (on !== undefined) glow.style.opacity = on ? '1' : '0'
      if (at) {
        hand.style.setProperty('--way', (slow ?? 0) + 'ms')
        hand.style.opacity = '1'
        hand.style.translate = at.x + 'px ' + at.y + 'px'
        hand.toggleAttribute('data-left', at.x > innerWidth - 130)
        hand.toggleAttribute('data-up', at.y > innerHeight - 50)
      } else if (on === false) hand.style.opacity = '0'
      if (down !== undefined) hand.toggleAttribute('data-down', down)
      ring.style.opacity = box ? '1' : '0'
      if (box) {
        ring.style.left = box.x - 3 + 'px'
        ring.style.top = box.y - 3 + 'px'
        ring.style.width = box.width + 6 + 'px'
        ring.style.height = box.height + 6 + 'px'
      }
      if (wave && at) {
        const el = part('wave')
        el.style.left = at.x + 'px'
        el.style.top = at.y + 'px'
        setTimeout(() => el.remove(), 600)
      }
    },
    hide: (away) => host.style.setProperty('visibility', away ? 'hidden' : 'visible', 'important'),
    remove() {
      host.remove()
      delete globalThis.aiboHand
    }
  }
}
module.exports = { drawing }
