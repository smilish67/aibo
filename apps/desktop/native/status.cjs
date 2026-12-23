// What a program says about itself, as described by OSC 7501 (Program Status Protocol, revision 0.4,
// https://www.superlogical.com/rex/docs/build/program-status). Every report is untrusted input:
// one that breaks a limit is dropped whole, and nothing of it is ever sent back.
const states = new Set(['idle', 'working', 'done', 'blocked', 'error'])
const kinds = new Set(['permission', 'question', 'auth'])
const answer =
  '\x1b]7501;?:states=' + [...states].join(',') + ':kinds=' + [...kinds].join(',') + '\x1b\\'
const name = /^[A-Za-z0-9_.+-]{1,32}$/
const control = /[\u0000-\u001f\u007f-\u009f]/
// Direction overrides and other marks nobody can see could dress up a message.
const unseen = /[\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g

function text(value, encoded, decoded) {
  if (value.length > encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw Error()
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length > decoded) throw Error()
  const plain = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (control.test(plain)) throw Error()
  return plain.replace(unseen, '').trim() || undefined
}

/** One report, 'ask' for the question whether reports are understood, or nothing. */
function read(data) {
  if (data.trim() === '?') return 'ask'
  // OSC, "7501;" and the terminator belong to the limit of the whole sequence.
  if (data.length > 4096 - 9) return
  const pairs = {}
  for (const pair of data.split(':')) {
    const at = pair.indexOf('=')
    const key = pair.slice(0, Math.max(at, 0)).trim()
    const value = pair.slice(at + 1).trim()
    if (key.length > 16) return
    if (/^[a-z]+$/.test(key) && /^[A-Za-z0-9_.,+/=-]*$/.test(value)) pairs[key] = value
  }
  const { state } = pairs
  if (state !== 'clear' && !states.has(state)) return
  const id = pairs.id ?? ''
  if ('id' in pairs) {
    const path = id.split('/')
    if (id.length > 128 || path.length > 8 || !path.every((part) => name.test(part))) return
  }
  if (state === 'clear') return { state, id }
  try {
    return {
      state,
      id,
      kind: state === 'blocked' && kinds.has(pairs.kind) ? pairs.kind : undefined,
      progress:
        ['working', 'blocked'].includes(state) &&
        /^\d{1,3}$/.test(pairs.progress ?? '') &&
        Number(pairs.progress) <= 100
          ? Number(pairs.progress)
          : undefined,
      app: name.test(pairs.app ?? '') ? pairs.app : undefined,
      title: text(pairs.title ?? '', 256, 192),
      say: text(pairs.msg ?? '', 2732, 2048)
    }
  } catch {
    return
  }
}

const most = 64
/** The records of one terminal. The root record has the empty id. */
class Reports {
  records = new Map()
  apply(report) {
    const { id, state } = report
    if (state === 'clear') {
      for (const key of [...this.records.keys()])
        if (!id || key === id || key.startsWith(id + '/')) this.records.delete(key)
      return
    }
    this.records.delete(id)
    if (this.records.size >= most) this.records.delete(this.records.keys().next().value)
    this.records.set(id, report)
  }
  /** A shell prompt, or the end of the program, leaves only what it finished with. */
  rest(ended) {
    for (const [id, { state }] of this.records)
      if (state === 'working' || state === 'blocked' || (ended && state === 'idle'))
        this.records.delete(id)
  }
  /** The person looked at the result, so it is no longer news. */
  seen() {
    for (const [id, record] of this.records)
      if (record.state === 'done') this.records.set(id, { ...record, state: 'idle' })
  }
  app(id) {
    for (let at = id; ; at = at.slice(0, Math.max(at.lastIndexOf('/'), 0))) {
      const app = this.records.get(at)?.app
      if (app || !at) return app
    }
  }
  sum() {
    const parts = [...this.records.values()].filter((r) => r.id)
    const root = this.records.get('')
    // A program may speak only through its parts. Then the one that needs a person speaks for it.
    const lead =
      root ??
      ['blocked', 'working', 'error', 'done', 'idle']
        .map((state) => parts.find((r) => r.state === state))
        .find(Boolean)
    if (!lead) return {}
    const { state, kind, progress, title, say } = lead
    return {
      state,
      kind,
      progress,
      app: this.app(lead.id),
      title: root ? title : undefined,
      say,
      parts: parts.map((r) => ({ id: r.id, state: r.state, kind: r.kind, title: r.title, say: r.say }))
    }
  }
}

module.exports = { read, answer, Reports }
