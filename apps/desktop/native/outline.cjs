// A page or a window for someone who cannot see it: its words in reading order, with a number on
// everything that can be pressed, filled in or chosen. A number belongs to one thing for as long as
// that thing exists, so an old number never reaches something else.

const controls = {
  button: 'button',
  link: 'link',
  textbox: 'textbox',
  searchbox: 'textbox',
  combobox: 'combobox',
  listbox: 'listbox',
  checkbox: 'checkbox',
  radio: 'radio',
  switch: 'switch',
  slider: 'slider',
  spinbutton: 'number',
  tab: 'tab',
  menuitem: 'menuitem',
  menuitemcheckbox: 'menuitem',
  menuitemradio: 'menuitem',
  option: 'option',
  treeitem: 'treeitem',
  DisclosureTriangle: 'button',
  PopUpButton: 'combobox',
  ColorWell: 'color',
  Date: 'date',
  DateTime: 'date',
  InputTime: 'time',
  Canvas: 'canvas'
}
const places = {
  navigation: 'navigation',
  contentinfo: 'footer',
  dialog: 'dialog',
  alertdialog: 'dialog',
  alert: 'alert',
  menu: 'menu'
}
const inline = new Set([
  'StaticText',
  'strong',
  'emphasis',
  'code',
  'mark',
  'time',
  'Abbr',
  'superscript',
  'subscript',
  'LabelText',
  'image',
  'insertion',
  'deletion'
])

const one = (text) =>
  String(text ?? '')
    .replace(/[\p{Co}\p{Cf}]/gu, '')
    .replace(/\s+/gu, ' ')
const cut = (text, most) => {
  const plain = one(text).trim()
  return plain.length > most ? plain.slice(0, most - 1).trimEnd() + '…' : plain
}

/** What only the person may fill in, whatever a page calls it. */
function secret({ type, autocomplete = '', name = '', id = '', label = '' }) {
  if (type === 'password') return 'password'
  const hints = autocomplete.toLowerCase().split(/\s+/)
  if (hints.some((h) => h.endsWith('-password'))) return 'password'
  if (hints.includes('one-time-code')) return 'code'
  if (hints.some((h) => /^cc-(number|csc|exp)/.test(h))) return 'card'
  const said = [name, id, label].join(' ')
  if (/passw(or)?d|passcode|비밀 ?번호|암호|\bpin\b|パスワード|暗証|密码|口令/i.test(said))
    return 'password'
  if (
    /\botp\b|(?:one.?time|verification|security|log.?in|sign.?in|auth\w*|access|confirmation).?code|2fa|(?:인증|보안|확인) ?(?:번호|코드)|確認コード|認証コード|認証番号|验证码|校验码|动态码/i.test(
      said
    )
  )
    return 'code'
  if (
    /card.?(number|no\b)|\bcv[cv]2?\b|카드 ?번호|カード番号|卡号|安全码|身份证号|주민.{0,2}번호|계좌 ?비밀/i.test(
      said
    )
  )
    return 'card'
}

/** Writes lines of text and gives out the numbers. */
function writer(number) {
  const lines = []
  let line = ''
  let lead = ['', '']
  const end = () => {
    const text = line.replace(/\s+/gu, ' ').trim()
    if (text) {
      lines.push(lead[0] + text)
      lead = [lead[1], lead[1]]
    }
    line = ''
  }
  return {
    lines,
    end,
    say: (text) => void (line += one(text)),
    /** What the next line and those after it begin with, until it is changed. */
    lead(first, rest = first) {
      end()
      const before = lead[1]
      lead = [first, rest]
      return before
    },
    /** One thing to act on. */
    thing(key, { kind, name, said, value, state = [], to }) {
      const n = number(key, { kind, name, said })
      const facts = [
        n + ' ' + kind,
        name,
        ...(value === undefined ? [] : ['= ' + value]),
        ...(to ? ['→ ' + to] : []),
        ...(state.length ? ['(' + state.join(', ') + ')'] : [])
      ]
      line += (line && !/\s$/u.test(line) ? ' ' : '') + '[' + facts.filter(Boolean).join(' ') + '] '
    }
  }
}

const prop = (node, name) => node.properties?.find((p) => p.name === name)?.value?.value
/** The words inside a node, for things that hold text of their own. */
function words(node, frame, most = 400) {
  let text = ''
  const read = (n) => {
    if (!n || text.length > most) return
    if (n.role?.value === 'StaticText') return void (text += n.name?.value ?? '')
    if (n.role?.value === 'paragraph' || n.role?.value === 'LineBreak') text += ' '
    for (const id of n.childIds ?? []) read(frame.nodes.get(id))
  }
  read(node)
  return cut(text, most)
}

/** Whether there is something of these kinds inside it. */
function contains(node, frame, kinds) {
  return (node.childIds ?? []).some((id) => {
    const child = frame.nodes.get(id)
    if (!child) return false
    return (!child.ignored && kinds.has(controls[child.role?.value])) || contains(child, frame, kinds)
  })
}
const fields = new Set(['textbox', 'combobox'])
const any = new Set(Object.values(controls))
/** Whether it says something apart from the things to press inside it. */
function speaks(node, frame) {
  return (node.childIds ?? []).some((id) => {
    const child = frame.nodes.get(id)
    const role = child?.role?.value
    if (!child || controls[role]) return false
    return role === 'StaticText' ? !!one(child.name?.value).trim() : speaks(child, frame)
  })
}

/** Whether what it holds stands in more than one line. */
function divided(node, frame) {
  return (node.childIds ?? []).some((id) => {
    const child = frame.nodes.get(id)
    return child && (frame.dom.get(child.backendDOMNodeId)?.block || divided(child, frame))
  })
}

/**
 * The outline of a page. A frame has the nodes of its accessibility tree by id, its `root`, what the
 * browser knows of each element in `dom`, and `inner(element)` for the frame an element holds.
 * `pressed` is the key of what was pressed last.
 */
function outline(top, number, pressed) {
  const { lines, say, end, lead, thing } = writer(number)
  const site = URL.canParse(top.url) ? new URL(top.url).host : ''

  function control(node, frame, kind, info) {
    const name = cut(node.name?.value, 160)
    const state = []
    if (prop(node, 'disabled')) state.push('disabled')
    if (prop(node, 'focused')) state.push('focused')
    if (prop(node, 'invalid') === 'true') state.push('invalid')
    if (prop(node, 'expanded') !== undefined) state.push(prop(node, 'expanded') ? 'open' : 'closed')
    let value
    let to
    if (info.type === 'file') kind = 'file'
    const own = secret({ ...info, label: name })
    if (['textbox', 'number', 'date', 'time', 'combobox'].includes(kind)) {
      if (prop(node, 'required')) state.push('required')
      const held = one(node.value?.value).trim() || (info.rich ? words(node, frame) : '')
      if (own && kind !== 'combobox') {
        kind = own
        state.push(held ? 'filled in' : 'empty', 'only the user fills this in')
      } else value = held ? JSON.stringify(cut(held, 400)) : 'empty'
    }
    if (kind === 'slider') value = one(node.value?.value)
    if (['checkbox', 'switch', 'radio', 'menuitem'].includes(kind)) {
      const on = prop(node, 'checked') ?? prop(node, 'pressed')
      if (on !== undefined || kind !== 'menuitem') state.push(String(on) === 'true' ? 'on' : 'off')
    } else if (prop(node, 'pressed') !== undefined)
      state.push(String(prop(node, 'pressed')) === 'true' ? 'on' : 'off')
    if ((kind === 'tab' || kind === 'option') && prop(node, 'selected')) state.push('selected')
    if (kind === 'link' && info.href && URL.canParse(info.href, frame.url)) {
      const url = new URL(info.href, frame.url)
      if (/^https?:$/.test(url.protocol) && url.host !== site) to = url.host
      else if (!name) to = cut(url.pathname, 60)
    }
    thing(frame.key(node.backendDOMNodeId), {
      kind,
      name: name || (to ? '' : info.hint ? '? ' + info.hint : ''),
      // What it said when it was read. By the time it is used it may say something else.
      said: one(node.name?.value).trim(),
      value,
      state,
      to
    })
    // What a closed list offers, so that choosing needs no look inside first.
    if (info.tag === 'SELECT') {
      const choices = []
      const read = (n) => {
        if (n?.role?.value === 'option' || n?.role?.value === 'menuitem')
          choices.push(cut(n.name?.value, 40))
        else for (const id of n?.childIds ?? []) read(frame.nodes.get(id))
      }
      read(node)
      const rest = choices.length - 14
      if (choices.length)
        say('{' + choices.slice(0, 14).join(' | ') + (rest > 0 ? ' | … ' + rest + ' more' : '') + '} ')
    }
  }

  function walk(node, frame, { depth = 0, area = '' } = {}) {
    if (!node) return
    const role = node.role?.value
    if (role === 'InlineTextBox' || role === 'ListMarker') return
    if (role === 'StaticText') return say(node.name?.value)
    if (role === 'LineBreak') return end()
    const info = frame.dom.get(node.backendDOMNodeId) ?? {}
    if (info.ours) return
    const inside = (next = {}) => {
      for (const id of node.childIds ?? []) walk(frame.nodes.get(id), frame, { depth, area, ...next })
    }
    const inner = info.tag && /^I?FRAME$/.test(info.tag) && frame.inner(node.backendDOMNodeId)
    if (inner) {
      end()
      walk(inner.root, inner, { depth })
      return end()
    }
    // A list or a chooser the page draws itself only holds the things one presses.
    const holds =
      (role === 'listbox' && info.tag !== 'SELECT') ||
      (role === 'combobox' &&
        info.tag !== 'SELECT' &&
        info.tag !== 'INPUT' &&
        contains(node, frame, fields))
    const kind = !node.ignored && !holds && (controls[role] ?? (info.rich ? 'textbox' : undefined))
    if (kind) return control(node, frame, kind, info)
    if (node.ignored && info.rich) return control(node, frame, 'textbox', info)
    if (role === 'image') {
      const name = cut(node.name?.value, 100)
      if (info.press && !area)
        return thing(frame.key(node.backendDOMNodeId), { kind: 'image', name: name || info.hint })
      return void (name && say(' (image: ' + name + ') '))
    }
    if (role === 'heading') {
      end()
      say('#'.repeat(Math.min(6, prop(node, 'level') ?? 2)) + ' ')
      inside()
      return end()
    }
    if (role === 'row') {
      const cells = (node.childIds ?? []).map((id) => frame.nodes.get(id)).filter(Boolean)
      end()
      say('|')
      for (const cell of cells) {
        walk(cell, frame, { depth, area })
        say(' | ')
      }
      return end()
    }
    // Something without a role of its own that a click still does something to. One that only
    // holds other things to press is left out: many pages listen for every click in one place.
    const holding = info.press && contains(node, frame, any)
    const press =
      info.press && !area && role !== 'LabelText' && (!holding || (info.pointer && speaks(node, frame)))
    // When a press opened a list inside the very thing that was pressed, each line of it is a choice.
    const choice = area === 'opened' && info.block && !divided(node, frame) && !!words(node, frame, 8)
    if (press || choice) {
      end()
      const key = frame.key(node.backendDOMNodeId)
      const name = cut(node.name?.value, 60)
      const about = name || (words(node, frame, 8) || !info.hint ? '' : '? ' + info.hint)
      thing(key, { kind: 'area', name: about })
      inside({ area: key === pressed ? 'opened' : 'closed' })
      return end()
    }
    if (places[role]) {
      end()
      const name = cut(node.name?.value, 80)
      say('<' + places[role] + (name ? ' ' + name : '') + '>')
      end()
      inside()
      end()
      say(places[role] === 'dialog' ? '</dialog>' : '')
      return end()
    }
    if (role === 'listitem') {
      const margin = '  '.repeat(Math.min(4, depth))
      const before = lead(margin + '- ', margin + '  ')
      inside({ depth: depth + 1 })
      return void lead(before)
    }
    if (role === 'cell' || role === 'gridcell' || role === 'columnheader' || role === 'rowheader')
      return inside()
    if (inline.has(role) || info.inline || (node.ignored && !info.block)) return inside()
    end()
    inside()
    end()
  }
  walk(top.root, top)
  end()
  return lines
}

/** What is different now, or undefined when it is easier to read all of it. */
function changes(before, after) {
  let from = 0
  while (from < before.length && from < after.length && before[from] === after[from]) from++
  let tail = 0
  while (
    tail < before.length - from &&
    tail < after.length - from &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  )
    tail++
  const old = before.slice(from, before.length - tail)
  const now = after.slice(from, after.length - tail)
  if (old.length * now.length > 1_000_000) return
  // The longest run of lines both have in common. The rest came or went.
  const width = now.length + 1
  const common = new Uint16Array((old.length + 1) * width)
  for (let i = old.length - 1; i >= 0; i--)
    for (let j = now.length - 1; j >= 0; j--)
      common[i * width + j] =
        old[i] === now[j]
          ? common[(i + 1) * width + j + 1] + 1
          : Math.max(common[(i + 1) * width + j], common[i * width + j + 1])
  const result = []
  for (let i = 0, j = 0; i < old.length || j < now.length;)
    if (i < old.length && j < now.length && old[i] === now[j]) {
      i++
      j++
    } else if (
      j < now.length &&
      (i >= old.length || common[i * width + j + 1] >= common[(i + 1) * width + j])
    )
      result.push('+ ' + now[j++])
    else result.push('- ' + old[i++])
  if (result.length > Math.max(40, after.length * 0.5)) return
  return result
}

module.exports = { outline, changes, writer, secret, cut, one }
