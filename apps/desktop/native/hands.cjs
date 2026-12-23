// What Core may do with the pages of the browser while Aibo works: read them, use them, show how
// they look. A page it uses is the one in the person's tab, with whatever they are signed in to.
const { app } = require('electron')
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { basename, extname, join } = require('node:path')
const { handOn } = require('./hand.cjs')
const {
  arrange,
  browser,
  createPage,
  end,
  lend,
  networkPolicy,
  onTyped,
  pageOf,
  pulse,
  scaleOf
} = require('./web.cjs')

const minutes = 60_000
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const trouble = (code, detail) => Object.assign(Error(code), { code, detail })

function handsOnPages({ origin, tell }) {
  const allowed = networkPolicy(origin)
  const ses = browser(allowed)
  /** Pages Aibo has touched, until they are let go for good. */
  const used = new Set()

  // --- Whose site it is ------------------------------------------------------------------------
  // A site that remembers someone may have signed them in. Unless only Aibo was ever there.
  const file = join(app.getPath('userData'), 'visited-by-aibo.json')
  let strangers = new Set()
  try {
    strangers = new Set(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    // Nothing visited yet.
  }
  function keep() {
    try {
      writeFileSync(file, JSON.stringify([...strangers].slice(-400)), { mode: 0o600 })
    } catch {
      // Then it asks once more than it has to.
    }
  }
  const within = (host, site) => host === site || host.endsWith('.' + site)
  async function owner(url) {
    if (!URL.canParse(url)) return { site: '', personal: false }
    const { hostname, host } = new URL(url)
    const cookies = await ses.cookies.get({ url }).catch(() => [])
    const [widest] = cookies
      .filter((c) => c.httpOnly)
      .map((c) => c.domain.replace(/^\./, ''))
      .sort((a, b) => a.length - b.length)
    const root = widest ?? hostname.replace(/^www\./, '')
    const stranger = [...strangers].some((host) => within(host, root))
    // One sign-in may reach several places. A word of the person is for the one that was named.
    const site = host.replace(/^www\./, '')
    return { site, root, personal: !!widest && !stranger, known: cookies.length > 0 }
  }
  /** The person was here themself. */
  function belongs(url) {
    if (!strangers.size) return
    void owner(url).then(({ root }) => {
      const mine = [...strangers].filter((host) => within(host, root))
      for (const host of mine) strangers.delete(host)
      if (mine.length) keep()
    })
  }
  onTyped(belongs)
  async function arrive(url) {
    const { known } = await owner(url)
    if (known) return
    strangers.add(new URL(url).hostname)
    keep()
  }

  // --- Files a page gives out ---------------------------------------------------------------------
  ses.on('will-download', (_event, item, wc) => {
    const tab = [...used].find((t) => t.wc === wc)
    if (!tab?.hand.acting && !tab?.opening) return
    // No window that asks where to. It goes where the browser of the person would put it too.
    const folder = app.getPath('downloads')
    const name = basename(item.getFilename()).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'download'
    let path = join(folder, name)
    for (let n = 2; existsSync(path); n++)
      path = join(folder, basename(name, extname(name)) + ' (' + n + ')' + extname(name))
    item.setSavePath(path)
    tab.saved = true
    tab.hand.wait(
      new Promise((resolve) =>
        item.once('done', (_e, state) => {
          tab.hand.note(
            state === 'completed'
              ? 'Saved a file: ' + path + ' (' + item.getReceivedBytes() + ' bytes)'
              : 'A download did not finish: ' + name
          )
          resolve()
        })
      )
    )
  })

  // --- Taking a page and letting it go --------------------------------------------------------------
  const watched = (tab) =>
    (tab.at === 'shown' && !tab.desk.win.isMinimized() && tab.desk.win.isVisible()) ||
    Date.now() - (tab.seen ?? 0) < 3000
  function take(tab, name) {
    clearTimeout(tab.idle)
    tab.used = true
    used.add(tab)
    arrange(tab)
    if (name) tab.name = name
    if (tab.hand) return
    const opened = []
    tab.hand = handOn(tab.wc, {
      name: () => tab.name,
      scale: () => scaleOf(tab),
      watched: () => watched(tab),
      awake: (on) => pulse(tab, on),
      told: (what) => tell({ page: { key: tab.key, what } }),
      navigate: (url) => tab.navigate(new URL(url).href)
    })
    tab.guest = {
      acting: () => tab.hand.acting,
      gives: (input) => tab.hand.gives(input),
      // The person sits down at the PC again.
      fetched: () => void part(tab, true).catch(() => {}),
      // What a step opens in a new tab stays in the background, and Aibo hears of it.
      opened(url) {
        if (!tab.hand.acting) return false
        if (opened.length < 8) opened.push(url)
        return true
      }
    }
    tab.taken = () => opened.splice(0)
    tab.wc.once('destroyed', () => {
      used.delete(tab)
      tell({ page: { key: tab.key, what: 'closed' } })
    })
  }
  /** To whoever goes on with it here: the person, or Aibo. */
  async function part(tab, person) {
    await tab.hand.leave(person)
    lend(tab)
  }
  /** A page that is not made for a narrow place gets the width it needs. */
  async function fitted(tab, { width, height }) {
    tab.asked = { width, height, url: tab.wc.getURL() }
    lend(tab, { width, height })
    await wait(200)
    const wide = Math.min(1280, await tab.hand.wide())
    if (wide > width * 1.15) lend(tab, { width: wide, height: Math.round((height * wide) / width) })
  }
  function find(key) {
    const tab = pageOf(key)
    if (!tab || tab.wc.isDestroyed()) throw trouble('closed')
    take(tab)
    return tab
  }
  /** Finds the page of a tab, or opens it where nobody sees it. */
  async function open({ key, url, name }) {
    const running = pageOf(key)
    if (running && !running.wc.isDestroyed()) {
      take(running, name)
      if (running.error && url) running.navigate(running.url || url)
      return running
    }
    if (!url || !allowed(url)) throw trouble(url ? 'blocked' : 'closed')
    await arrive(url)
    const tab = createPage(key, allowed)
    take(tab, name)
    tab.opening = true
    tab.navigate(new URL(url).href)
    await arrived(tab)
    tab.opening = false
    return tab
  }
  /** Until there is something to read, or it is clear that nothing will come. */
  async function arrived(tab) {
    const { wc } = tab
    let ready = false
    const done = () => (ready = true)
    wc.once('dom-ready', done)
    const until = Date.now() + 15000
    while (!ready && !tab.error && !tab.saved && Date.now() < until && !wc.isDestroyed()) await wait(30)
    wc.off('dom-ready', done)
  }
  async function free(tab) {
    if (!tab.hand) return
    await part(tab, false)
    await tab.hand.release().catch(() => {})
    clearTimeout(tab.idle)
    if (tab.desk) {
      tab.used = false
      used.delete(tab)
      return arrange(tab)
    }
    // Nobody shows it. It waits a while in case the work goes on, and then the tab alone remains.
    tab.idle = setTimeout(() => {
      if (tab.desk) tab.used = false
      else end(tab)
      used.delete(tab)
    }, 10 * minutes)
    const idle = [...used].filter((t) => !t.desk && !t.hand.holds)
    for (const old of idle.slice(0, Math.max(0, idle.length - 8))) end(old)
  }
  const state = async (tab) => ({
    url: tab.url,
    title: tab.title,
    ...(tab.error ? { error: tab.error } : {}),
    ...(await owner(tab.url))
  })

  return {
    async 'page.look'({ key, url, name, whole }) {
      const tab = await open({ key, url, name })
      if (tab.saved) {
        // The address was a file and not a page.
        tab.saved = false
        const { events } = await tab.hand.answer(false)
        if (!tab.wc.getURL()) {
          end(tab)
          return { events, file: true }
        }
      }
      if (tab.error) return state(tab)
      // Only a page it holds has a picture while nobody shows it.
      if (tab.at !== 'shown' && !tab.hand.theirs) await tab.hand.hold()
      const page = await tab.hand.look({ whole })
      return { ...(await state(tab)), ...page, theirs: tab.hand.theirs }
    },
    async 'page.about'({ key, step }) {
      const tab = find(key)
      const about = await tab.hand.about(step)
      return { ...about, ...(await owner(about.url)) }
    },
    'page.point': ({ key, step }) => find(key).hand.point(step),
    async 'page.act'({ key, step }) {
      const tab = find(key)
      if (step.do === 'open') {
        if (!allowed(step.url)) throw trouble('blocked')
        await arrive(step.url)
      }
      const done = await tab.hand.act(step)
      return { ...done, opened: tab.taken(), ...(await state(tab)) }
    },
    async 'page.answer'({ key, yes, words }) {
      const tab = find(key)
      const done = await tab.hand.answer(yes, words)
      return { ...done, opened: tab.taken(), ...(await state(tab)) }
    },
    async 'page.picture'({ key, width, quality, hand, live }) {
      const tab = pageOf(key)
      if (!tab?.hand || tab.wc.isDestroyed()) throw trouble('closed')
      if (live) tab.seen = Date.now()
      const image = await tab.hand.picture({ width, quality, hand })
      if (!image) return
      return { ...image, data: image.data.toString('base64') }
    },
    /** The person does something themself, or is done with it. */
    'page.leave': ({ key, person }) => part(find(key), person),
    /** They do it on a phone, on a screen with a place of this size for it. */
    async 'page.lend'({ key, width, height }) {
      const tab = find(key)
      await tab.hand.leave(true, true)
      await fitted(tab, { width, height })
    },
    async 'page.touch'({ key, step }) {
      const tab = find(key)
      if (step.do === 'type') belongs(tab.wc.getURL())
      const done = await tab.hand.touch(step)
      if (tab.asked && tab.afar && !done.question && step.do !== 'scroll') {
        const place = (url) => url.split(/[?#]/)[0]
        if (place(tab.asked.url) !== place(tab.wc.getURL())) {
          await fitted(tab, tab.asked)
          return { ...done, fresh: true }
        }
      }
      return done
    },
    'page.owner': ({ url }) => owner(url),
    /** Whether a page still runs, and what it wants to know. */
    'page.now'({ key }) {
      const tab = pageOf(key)
      return { running: !!tab?.hand && !tab.wc.isDestroyed(), question: tab?.hand?.question }
    },
    /** The request is over. */
    async 'page.free'({ keys }) {
      for (const key of keys) {
        const tab = pageOf(key)
        if (tab) await free(tab)
      }
    },
    /** Its tab was closed. */
    'page.drop'({ keys }) {
      for (const key of keys) {
        const tab = pageOf(key)
        if (tab?.used) end(tab)
        used.delete(tab)
      }
    }
  }
}
module.exports = { handsOnPages }
