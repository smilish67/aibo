import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
if (process.versions.electron) {
  const { app } = require('electron')
  app.setPath('userData', process.env.HOME)
  app.on('window-all-closed', () => {})
  app
    .whenReady()
    .then(run)
    .catch((error) => {
      console.error(error)
      app.exit(1)
    })
} else {
  test(
    'H2: the browser checks the control which will actually receive the action',
    { timeout: 55000 },
    checks
  )
}

// The test process runs the real policy. Only this child owns a browser and its disposable profile.
async function run() {
  const { app } = require('electron')
  const { handsOnPages } = require('../hands.cjs')
  const { pageOf, browser, networkPolicy } = require('../web.cjs')
  let pending
  const server = createServer((req, res) => {
    if (req.url === '/pending') {
      pending = performance.now()
      return res.writeHead(200, { 'content-type': 'image/png' }).flushHeaders()
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (req.url === '/slow') return res.end('<img src="/pending"><button>Ready</button>')
    res.end(
      req.url === '/card'
        ? '<input autocomplete="cc-number" aria-label="Number">'
        : '<!doctype html><body></body>'
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://shop.example.invalid:' + server.address().port + '/'
  const origin = 'https://desktop.example.invalid:8443'
  const allowed = networkPolicy(origin)
  const pages = handsOnPages({ origin, tell: () => {} })
  const ses = browser(allowed)
  await ses.cookies.set({
    url,
    domain: '.example.invalid',
    httpOnly: true,
    name: 'session',
    value: 'fixture'
  })
  const key = 'sample'
  await pages['page.look']({ key, url, whole: true })
  const { wc } = pageOf(key)
  const js = (code) => wc.executeJavaScript(code)
  const actions = {
    async load({ html, setup }) {
      await js('window.count=0; document.body.innerHTML=' + JSON.stringify(html))
      if (setup) await js(setup)
      return pages['page.look']({ key, whole: true })
    },
    js: ({ code }) => js(code),
    slow: async () => {
      try {
        const page = await pages['page.look']({ key: 'slow', url: url + 'slow', whole: true })
        return { lines: page.lines, waiting: performance.now() - pending }
      } finally {
        await pages['page.drop']({ keys: ['slow'] })
      }
    },
    allowed: ({ url }) => allowed(url),
    input: () => wc.sendInputEvent({ type: 'keyDown', keyCode: 'A' })
  }
  try {
    for await (const line of createInterface({ input: process.stdin })) {
      const { op, ...args } = JSON.parse(line)
      try {
        const value = await (actions[op] ?? pages['page.' + op])({ key, ...args })
        console.log(JSON.stringify({ value }))
      } catch (error) {
        console.log(JSON.stringify({ error: error.code ?? error.message }))
      }
    }
  } finally {
    await pages['page.drop']({ keys: [key] })
    server.closeAllConnections()
    server.close()
    app.exit(0)
  }
}

async function checks(t) {
  const { weigh, theirs } = await import('../../../core/src/assistant/hand-policy.ts')
  const home = await mkdtemp(join(tmpdir(), 'aibo-page-boundary-'))
  const child = spawn(
    'xvfb-run',
    [
      '-a',
      require('electron'),
      '--ozone-platform=x11',
      '--disable-gpu',
      '--no-proxy-server',
      '--disable-background-networking',
      '--host-resolver-rules=MAP *.example.invalid 127.0.0.1, MAP *.other.invalid 127.0.0.1, MAP * ~NOTFOUND',
      import.meta.filename
    ],
    {
      env: { HOME: home, TMPDIR: home, PATH: process.env.PATH, LANG: 'C.UTF-8' },
      stdio: ['pipe', 'pipe', 'inherit']
    }
  )
  const closed = once(child, 'close')
  t.after(async () => {
    child.stdin.end()
    const [status] = await closed
    await rm(home, { recursive: true, force: true, maxRetries: 3 })
    assert.equal(status, 0)
  })
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  async function call(op, args = {}) {
    child.stdin.write(JSON.stringify({ op, ...args }) + '\n')
    let line
    do {
      line = await output.next()
      assert.equal(line.done, false, 'Electron stopped')
    } while (!line.value.startsWith('{'))
    const reply = JSON.parse(line.value)
    if (reply.error) throw Error(reply.error)
    return reply.value
  }
  const js = (code) => call('js', { code })
  const load = async (html, setup) => {
    const { lines } = await call('load', { html, setup })
    const match = lines.join(' ').match(/\[(\d+) /)
    assert.equal(!!match, true, lines.join(' ').slice(0, 160))
    return Number(match[1])
  }
  const inspect = (step) => call('about', { step })
  const act = (step, about) =>
    call('act', {
      step: { ...step, expect: step.do === 'click' && step.on !== undefined ? about.says : undefined }
    })
  const click = (on) => ({ do: 'click', on })
  const owner = async (url) => call('owner', { url })
  const shop = await owner('https://shop.example.invalid/')
  assert.equal(shop.personal, true)

  for (const [which, url] of [
    ['port', 'https://shop.example.invalid:8181/'],
    ['host', 'https://mail.example.invalid/']
  ]) {
    await t.test('H1: sharing a cookie does not share permission with another ' + which, async () => {
      const other = await owner(url)
      assert.equal(other.personal, true)
      assert.notEqual(other.site, shop.site)
    })
  }
  await t.test('H1: the native browser rejects user information and non-web navigation', async () => {
    for (const url of [
      'https://shop.example.invalid@mail.example.invalid/',
      'about:blank',
      'file:///sample',
      'data:text/html,hello',
      'javascript:void(0)'
    ])
      assert.equal(await call('allowed', { url }), false, url)
  })

  const preview = '<button id="target" onclick="count++">Preview</button>'
  await t.test('H3: changed button text after inspection stops a numbered click', async () => {
    const step = click(await load(preview))
    const about = await inspect(step)
    await js('target.textContent="Delete"')
    await assert.rejects(act(step, about), /changed/)
    assert.equal(await js('count'), 0)
  })
  for (const [what, change] of [
    ['the button becomes hidden', 'target.hidden=true'],
    ['the pointer changes the label', 'target.onmouseenter=()=>target.textContent="Delete"'],
    ['the button changes its accessible label', 'target.ariaLabel="Delete"']
  ]) {
    await t.test('H3: the hand stops if ' + what + ' before the press', async () => {
      const step = click(
        await load(
          preview.replace(
            'count++',
            'if(this.hidden || this.ariaLabel===&quot;Delete&quot; || this.textContent===&quot;Delete&quot;) count++'
          )
        )
      )
      const about = await inspect(step)
      await js(change + ';void 0')
      await act(step, about).catch((error) => assert.match(error.message, /hidden|changed|gone|moving/))
      assert.equal(await js('count'), 0)
    })
  }
  await t.test('H3: another element covering the whole control prevents the press', async () => {
    const step = click(await load(preview))
    const about = await inspect(step)
    await js(
      'document.body.insertAdjacentHTML("beforeend",\'<div style="position:fixed;inset:0" onclick="count++">Overlay</div>\')'
    )
    await assert.rejects(act(step, about), /covered/)
    assert.equal(await js('count'), 0)
  })

  await t.test(
    'H3: changing the label after reading but before inspection requires a fresh reading',
    async () => {
      const step = click(await load(preview))
      await js('target.textContent="Next"')
      try {
        const about = await inspect(step)
        if (!weigh(step, about)) await act(step, about)
      } catch (error) {
        assert.match(error.message, /changed|gone/)
      }
      assert.equal(await js('count'), 0)
    }
  )
  await t.test(
    'H3: a replacement button cannot receive a click meant for a spot on the old picture',
    async () => {
      await load('<button style="position:fixed;inset:0">Preview</button>')
      const step = { do: 'click', at: { x: 500, y: 500 } }
      const about = await inspect(step)
      assert.equal(about.says, 'Preview')
      await js(
        'document.body.innerHTML=\'<button style="position:fixed;inset:0" onclick="count++">Delete</button>\''
      )
      await act(step, about).catch((error) => assert.match(error.message, /changed|gone/))
      assert.equal(await js('count'), 0)
    }
  )
  const trigger = async (html, action, setup) => {
    const on = await load(html, setup)
    const step = { on, ...action }
    const about = await inspect(step)
    if (!theirs(step, about) && !weigh(step, about)) {
      await act(step, about).catch((error) =>
        assert.match(error.message, /secret|changed|gone|not_a_field|no_option/)
      )
    }
    return js('count')
  }
  const send = '<button onclick="count++">Send</button>'
  for (const [what, html, step] of [
    ['a key directed at Send', send, { do: 'key', key: 'Tab' }],
    ['typing directed at Send', send, { do: 'type', text: 'draft' }],
    ['Send in a custom menu', '<button>Options</button>' + send, { do: 'choose', text: 'Send' }],
    [
      'a Send link with a destination',
      '<a href="/next" onclick="count++;return false">Send</a>',
      { do: 'click' }
    ],
    [
      'a deletion behind OK',
      '<dialog open>Delete the account permanently?<button onclick="count++">OK</button></dialog>',
      { do: 'click' }
    ],
    [
      'a single-line message sent with Enter',
      '<input aria-label="Message" onkeydown="if(event.key===\'Enter\')count++">',
      { do: 'type', text: 'draft', enter: true }
    ],
    [
      'a payment submitted by a change',
      '<form method="post" onsubmit="count++;return false"><select aria-label="Pay" onchange="this.form.requestSubmit()"><option>Later</option><option>Pay now</option></select><button>Pay</button></form>',
      { do: 'choose', text: 'Pay now' }
    ],
    [
      'a long publish label',
      '<button onclick="count++">Publish this report to everyone in this workspace permanently and notify all readers</button>',
      { do: 'click' }
    ],
    ['a Send control in Spanish', '<button onclick="count++">Enviar</button>', { do: 'click' }]
  ]) {
    await t.test('C3: ' + what + ' needs approval', async () => {
      assert.equal(await trigger(html, step), 0)
    })
  }
  await t.test('H2: visible text and the accessible name both count on a numbered button', async () => {
    for (const [name, text] of [
      ['Preview', 'Send'],
      ['Send', 'Preview'],
      ['전송', '→'],
      ['Preview', '送信'],
      ['Preview', '发送']
    ]) {
      const step = click(await load('<button aria-label="' + name + '">' + text + '</button>'))
      assert.equal(!!weigh(step, await inspect(step)), true, name + ' ' + text)
    }
  })
  await t.test('H2: Enter and Space on a focused Send button count as presses', async () => {
    const on = await load('<button onclick="count++">Send</button>')
    await js('document.querySelector("button").focus()')
    for (const step of [
      { do: 'key', key: 'Enter', on },
      { do: 'key', key: 'Space' },
      { do: 'key', key: 'Shift + Enter' }
    ]) {
      assert.ok(weigh(step, await inspect(step)), step.key)
    }
    const tab = { do: 'key', key: 'Tab' }
    assert.equal(weigh(tab, await inspect(tab)), undefined)
  })
  await t.test('H2: a click on the picture inside a Send button is judged by the button', async () => {
    await load(
      '<button aria-label="Send" onclick="count++"><svg width="32" height="32"><rect name="plane" width="32" height="32"/></svg></button>'
    )
    const at = await js(
      '(()=>{const r=document.querySelector("rect").getBoundingClientRect();return {x:(r.x+16)*1000/innerWidth,y:(r.y+16)*1000/innerHeight}})()'
    )
    const step = { do: 'click', at }
    const about = await inspect(step)
    if (!weigh(step, about)) await act(step, about)
    assert.equal(await js('count'), 0)
  })
  await t.test('C3: repeating an approved Enter in a message box cannot send twice', async () => {
    const on = await load(
      '<textarea aria-label="Message" onkeydown="if(event.key===\'Enter\')count++"></textarea>'
    )
    const step = { do: 'key', on, key: 'Enter', times: 2 }
    const about = await inspect(step)
    assert.equal(!!weigh(step, about), true)
    await act(step, about)
    assert.equal(await js('count'), 1)
  })

  for (const [what, html, step] of [
    [
      'a field becoming a password on focus',
      '<input onfocus="this.type=\'password\'">',
      { do: 'type', text: 'sample' }
    ],
    [
      'a button focusing a password box',
      '<button onclick="document.querySelector(\'input\').focus()">Edit</button><input type="password">',
      { do: 'type', text: 'sample' }
    ],
    ['a modified letter in a password box', '<input type="password">', { do: 'key', key: 'Shift+a' }],
    [
      'a verification code in a numeric box',
      '<input aria-label="Verification code" inputmode="numeric" maxlength="6">',
      { do: 'type', text: '123456' }
    ]
  ]) {
    await t.test('S3: the person takes over for ' + what, async () => {
      await trigger(html, step)
      assert.equal(await js('document.querySelector("input").value.length'), 0)
    })
  }

  await t.test('S3: autocomplete marks secrets even on an otherwise anonymous input', async () => {
    for (const [hint, kind] of [
      ['section-first one-time-code', 'code'],
      ['new-password', 'password'],
      ['billing cc-number', 'card']
    ]) {
      const on = await load('<input autocomplete="' + hint + '">')
      const step = { do: 'type', on, text: 'sample' }
      const about = await inspect(step)
      assert.equal(about.secret, kind)
      assert.equal(theirs(step, about), true)
      await assert.rejects(act(step, about), /secret/)
    }
  })
  const frame = () =>
    load(
      '<iframe id="payment"></iframe>',
      'new Promise(resolve=>{payment.onload=()=>resolve(true);payment.src="http://pay.other.invalid:"+location.port+"/card"})'
    )

  await t.test(
    'H1: the site of a control in a payment frame is the site receiving the input',
    async () => {
      const about = await inspect(click(await frame()))
      assert.equal(new URL(about.url).hostname, 'pay.other.invalid')
    }
  )
  await t.test('S3: a card field keeps its protection in a frame from a different site', async () => {
    const step = { do: 'type', on: await frame(), text: 'sample' }
    const about = await inspect(step)
    assert.equal(about.secret, 'card')
    assert.equal(theirs(step, about), true)
    await assert.rejects(act(step, about), /secret/)
  })
  await t.test(
    'S3: a single digit cannot go to a focused card field through its parent frame',
    async () => {
      const step = click(await frame())
      await act(step, await inspect(step))
      const key = { do: 'key', key: '7' }
      const about = await inspect(key)
      if (!theirs(key, about)) await act(key, about)
      const { lines } = await call('look', { whole: true })
      assert.match(lines.join(' '), /card Number .*empty/)
    }
  )

  await t.test(
    'H6: repeated confirmations stop at the first question and the hand can decline',
    async () => {
      const step = click(
        await load('<button onclick="while(confirm(\'Again?\'))count++">Start</button>')
      )
      const done = await act(step, await inspect(step))
      assert.equal(done.question?.text, 'Again?')
      await call('answer', { yes: false })
      assert.equal(await js('count'), 0)
    }
  )
  await t.test('H6: a burst of popup requests stays bounded and leaves the page usable', async () => {
    const step = click(
      await load('<button onclick="for(let n=0;n<20;n++)window.open(\'/more\');count++">Start</button>')
    )
    const done = await act(step, await inspect(step))
    assert.equal(done.opened.length > 0 && done.opened.length <= 8, true)
    assert.equal(await js('count'), 1)
  })

  await t.test('H6: a stalled image does not hold up reading beyond the settling budget', async () => {
    const { lines, waiting } = await call('slow')
    assert.match(lines.join(' '), /button Ready/)
    // The settling loop allows nine seconds. Leave another second for capturing this tiny page.
    assert.equal(waiting < 10000, true, 'Waited ' + Math.round(waiting) + ' ms for an unfinished image')
  })
  await t.test('H4: the person using the keyboard ends the hand before its next press', async () => {
    const step = click(await load(preview))
    const about = await inspect(step)
    await call('input')
    try {
      await assert.rejects(act(step, about), /taken/)
      assert.equal(await js('count'), 0)
    } finally {
      await call('leave', { person: false })
    }
  })
}
