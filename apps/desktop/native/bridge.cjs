// Core asks, the process that holds the terminals and the pages does it. A phone looks at a session
// the same way a window does, only that its picture goes through Core.
function bridge(sessions, { env, tell, news, notice, looking, phone, language, hands }) {
  const viewers = new Map()
  function drop(id) {
    const v = viewers.get(id)
    if (!v) return
    viewers.delete(id)
    sessions.leave(v.target, v)
  }
  function look({ viewer: id, target, spec, cols, rows }) {
    const v = {
      target,
      send(event) {
        if (viewers.get(id) !== v) return
        // The session went on without this place, or came to its end.
        if (event.type !== 'ready' && event.type !== 'data') viewers.delete(id)
        tell({ viewer: id, event })
      }
    }
    viewers.set(id, v)
    try {
      sessions.open(target, v, cols, rows, { ...spec, env: env() })
    } catch {
      v.send({ type: 'error' })
    }
  }
  function touch({ viewer: id, write, size, ack, seen, leave }) {
    const v = viewers.get(id)
    if (!v) return
    try {
      // The phone sends a line in one piece once it is written.
      if (write) sessions.write(v.target, v, write, true)
      if (size) sessions.resize(v.target, v, size.cols, size.rows)
      if (ack) sessions.ack(v.target, v, ack)
      if (seen) sessions.seen(v.target)
      if (leave) drop(id)
    } catch {
      sessions.leave(v.target, v)
      v.send({ type: 'error' })
    }
  }
  const work = {
    start({ target, spec, text }) {
      sessions.start(target, { ...spec, env: env() })
      return text ? sessions.type(target, text) : undefined
    },
    type: ({ target, text }) => sessions.type(target, text),
    read: ({ target, lines }) => sessions.read(target, lines),
    end: ({ target }) => sessions.end(target),
    looking,
    ...hands
  }
  sessions.on('change', (change) => tell({ change }))
  sessions.on('pasted', (pasted) => tell({ pasted }))
  return async (asked) => {
    if (asked.op === 'news') return news(asked)
    if (asked.op === 'notice') return notice(asked)
    if (asked.op === 'phone') return phone?.(asked)
    if (asked.op === 'language') return language?.(asked)
    if (asked.op === 'look') return look(asked)
    if (asked.op === 'touch') return touch(asked)
    try {
      tell({ reply: asked.ask, value: await work[asked.op](asked) })
    } catch (error) {
      tell({
        reply: asked.ask,
        error: String(error?.message || 'failed').slice(0, 80),
        ...(error?.detail ? { detail: String(error.detail).slice(0, 300) } : {})
      })
    }
  }
}

module.exports = { bridge }
