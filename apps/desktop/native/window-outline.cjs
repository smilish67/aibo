// The window of a program, written down like a page: see outline.cjs.
const { cut, one, secret, writer } = require('./outline.cjs')

const kinds = {
  50000: 'button',
  50002: 'checkbox',
  50003: 'combobox',
  50004: 'textbox',
  50005: 'link',
  50007: 'option',
  50011: 'menuitem',
  50013: 'radio',
  50015: 'slider',
  50016: 'number',
  50019: 'tab',
  50024: 'treeitem',
  50029: 'row',
  50030: 'textbox',
  50031: 'button',
  50035: 'button'
}
const [checkbox, combobox, image, list, menu, menubar, progress] = [
  50002, 50003, 50006, 50008, 50009, 50010, 50012
]
const [scrollbar, spinner, tabs, text, tooltip, thumb, page, titlebar, separator] = [
  50014, 50016, 50018, 50020, 50022, 50027, 50030, 50037, 50038
]
const rows = new Set([50007, 50024, 50029])
const skipped = new Set([scrollbar, tooltip, thumb, titlebar, separator])
const own = (node) => cut(node.name, 160)
/** Whether it stands in a new line of the window. */
const below = (before, node) =>
  !!before?.box && !!node.box && node.box[1] > before.box[1] + before.box[3] * 0.6
const presses = (node) => (node.inside ?? []).some((child) => child.press || presses(child))
/** Words that hold more than a line are written below the field and not into it. */
const long = (value) => value.length > 300 || /\n/.test(value.trim())

/** Every word that stands in it, apart from the things to press. */
function words(node, into = []) {
  for (const child of node.inside ?? [])
    if (child.type === text || child.type === 50004 || child.type === 50026 || child.type === 50025) {
      const said = one(child.type === 50004 ? child.value : child.name).trim()
      if (said) into.push(said)
      if (child.type !== text && child.type !== 50004) words(child, into)
    }
  return into
}
const level = (node) => Number(/(?:^|;)level=(\d)/.exec(node.web ?? '')?.[1])

/** What a small window of the program asks, when all one can do there is answer. */
function question(node) {
  let answers = 0
  let more = false
  const visit = (one) => {
    if (one.type === 50000 || one.type === 50005) answers++
    else if ([checkbox, combobox, spinner, list, 50004, 50013, 50023, 50028].includes(one.type))
      more = true
    for (const child of one.inside ?? []) visit(child)
  }
  visit(node)
  return !more && answers > 0 && answers < 6
    ? words(node).join(' ').slice(0, 400) || undefined
    : undefined
}
const signs = (node) => !!node.password || (node.inside ?? []).some(signs)

/** What a list offers that one opens to pick from. */
function choices(node) {
  if (node.type !== combobox) return []
  const inner = (node.inside ?? []).flatMap((c) => (c.type === list ? (c.inside ?? []) : [c]))
  return (node.choices ?? inner.filter((c) => c.type === 50007).map((c) => c.name)).filter(Boolean)
}

/** What the policy and the hand have to know of a thing. */
function about(node, window) {
  const kind = node.date
    ? 'date'
    : node.type === page && node.fixed
      ? 'text'
      : (kinds[node.type] ?? 'area')
  const value = node.value ?? ''
  const [, , width = 0, height = 0] = node.box ?? []
  const [, , wide = 1, high = 1] = window?.box ?? []
  return {
    key: node.key,
    kind,
    name: own(node) || words(node).join(' ').slice(0, 160),
    says: node.name ?? '',
    value,
    secret: node.password
      ? 'password'
      : kind === 'textbox'
        ? secret({ label: node.name, id: node.id })
        : undefined,
    writes: node.date || node.type === 50004 || node.type === page || node.type === combobox || node.text,
    many: node.type === page || height > 34 * ((window?.scale ?? 1) || 1) || /\n/.test(value),
    /** How much of the window it takes up: what one writes a text in is large. */
    share: (width * height) / (wide * high),
    options: choices(node),
    row: rows.has(node.type),
    id: /^\d*$/.test(node.id ?? '') ? undefined : cut(node.id, 80),
    box: node.box
  }
}

/**
 * `windows` is what the helper read: the window with its dialogs and open menus, the front one first.
 * `number(node, facts)` gives out the numbers.
 */
function windowOutline(windows, number) {
  const { lines, say, end, lead, thing } = writer(number)

  function control(node, window) {
    const facts = about(node, window)
    let { kind } = facts
    const state = []
    let value
    if (node.off) state.push('disabled')
    if (node.focus) state.push('focused')
    if (kind === 'checkbox' || node.on !== undefined)
      state.push(node.on === 1 ? 'on' : node.on === 2 ? 'partly on' : 'off')
    else if (kind === 'radio') state.push(node.picked ? 'on' : 'off')
    else if (node.picked) state.push('selected')
    if (node.open === 0 || node.open === 1) state.push(node.open ? 'open' : 'closed')
    let written
    if (facts.secret) {
      kind = facts.secret
      state.push('only the user fills this in')
    } else if (['textbox', 'combobox', 'number', 'date'].includes(kind)) {
      const held = node.value ?? (node.number === undefined ? '' : String(node.number))
      if (kind === 'textbox' && long(held)) written = held
      else value = held.trim() ? JSON.stringify(cut(held, 300)) : 'empty'
      if (node.fixed) state.push('read only')
      if (node.needed) state.push('required')
    } else if (kind === 'slider') value = node.value || String(node.number ?? '')
    const row = facts.row ? words(node) : []
    const name = own(node)
    const said = [name, ...row.filter((word) => !name.includes(word))].filter(Boolean).join(' | ')
    const hint = cut(node.help, 60) || cut(node.id?.replace(/^\d+$/, ''), 40)
    thing(node, {
      kind,
      name: said ? cut(said, 400) : hint && '? ' + hint,
      value,
      state
    })
    if (written === undefined) return
    const before = lead('  | ', '  | ')
    for (const line of written.replace(/\r\n?/g, '\n').split('\n').slice(0, 800)) {
      say(line.slice(0, 2000) || ' ')
      end()
    }
    lead(before)
  }

  /** Inside something to press only stands what one can press on its own. */
  function parts(node, window, depth) {
    for (const child of node.inside ?? []) {
      if (child.type === text || child.type === image) continue
      walk(child, window, depth, node)
    }
  }
  function walk(node, window, depth = 0, parent) {
    const { type } = node
    if (node.date) return control(node, window)
    if (skipped.has(type)) return
    const inside = (deeper = depth) => {
      // What one chooses a page with stands above the page.
      const all = [...(node.inside ?? [])]
      if (type === tabs) all.sort((a, b) => (b.type === 50019) - (a.type === 50019))
      all.forEach((child, i) => {
        if (below(all[i - 1], child)) end()
        // The words in front of a field are its name already.
        const next = all[i + 1]
        if (child.type === text && next && kinds[next.type] && one(child.name).trim() === own(next))
          return
        walk(child, window, deeper, node)
      })
    }
    if (type === text) {
      const n = level(node)
      if (n) {
        end()
        say('#'.repeat(Math.min(6, n)) + ' ' + own(node))
        return end()
      }
      if (node.press && !node.inside?.length) return control(node, window)
      return node.name && !presses(node) ? say(' ' + node.name + ' ') : inside()
    }
    if (type === image) {
      const name = own(node)
      if (node.press) return control(node, window)
      return void (name && name.length > 1 && say(' (image: ' + cut(name, 100) + ') '))
    }
    if (type === progress) {
      const n = node.value || node.number
      return say(` (${[own(node), n === undefined ? '' : String(n)].filter(Boolean).join(' ')}) `)
    }
    // A field that counts up and down is one thing, with its words and its two small buttons.
    if (type === combobox && node.inside?.some((c) => c.type === spinner)) {
      const field = node.inside.find((c) => c.type === 50004)
      if (field) return control({ ...field, name: node.name || field.name }, window)
    }
    // What a program shows of the web is a page. What one writes in is a field.
    const holds = type === page && node.inside?.length && !node.text
    if (kinds[type] && !holds) {
      const block = rows.has(type) || type === 50030 || type === 50011
      if (block && type !== 50011) end()
      if (type === 50024) {
        const before = lead('  '.repeat(Math.min(6, depth)))
        control(node, window)
        end()
        parts(node, window, depth + 1)
        return void lead(before)
      }
      control(node, window)
      if (type === combobox) {
        const names = choices(node).map((c) => cut(c, 40))
        if (names.length)
          say(
            '{' +
              names.slice(0, 14).join(' | ') +
              (names.length > 14 ? ` | … ${names.length - 14} more` : '') +
              '} '
          )
        return
      }
      if (type === 50004 || type === 50030 || type === 50015 || type === checkbox || type === spinner)
        return
      parts(node, window, depth)
      if (block && type !== 50011) end()
      return
    }
    // Something without a kind that a press still does something to.
    if ((node.press || node.on !== undefined) && type !== 50032 && own(node)) {
      control(node, window)
      return parts(node, window, depth)
    }
    if (type === menubar || type === menu) {
      if (type === menu) end()
      inside()
      return end()
    }
    const name = own(node)
    const titled =
      name && (type === 50026 || type === 50023 || type === list) && name !== own(parent ?? {})
    end()
    if (titled) {
      say(name + ':')
      end()
    }
    inside()
    end()
    if (node.scrolls && type !== 50033 && type !== 50026) {
      const [first, last, all] = node.part ?? []
      say(all ? `(${first}–${last} of ${all}, scroll for more)` : '(scroll for more)')
      end()
    }
  }

  for (const { title, top, waits, node, box, scale } of windows) {
    end()
    if (waits) {
      say(`(${cut(title, 80)} waits until this is answered.)`)
      end()
      continue
    }
    const window = { box: box ?? node.box, scale }
    if (top) walk({ ...node, type: 50033, name: '' }, window)
    else {
      const name = cut(title, 80)
      const from = lines.length
      say(name ? `<dialog ${name}>` : '<menu>')
      end()
      walk({ ...node, type: 50033, name: '' }, window)
      end()
      if (lines.length > from + 1) say(name ? '</dialog>' : '</menu>')
      else lines.length = from
    }
    end()
  }
  return lines
}
module.exports = { windowOutline, about, question, signs }
