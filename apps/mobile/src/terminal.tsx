import { useEffect, useRef, useState, useMemo } from 'react'
import { projectPath, post } from '@aibo/client'
import { TerminalSquare, Plus, ArrowUp, ArrowDown, CornerDownLeft, RefreshCw } from 'lucide-react'
import { useMobile, Failed, useData, message } from './common'
import {
  createTerminalAccessoryRepeatController,
  createTerminalAccessoryRepeatSender,
  TERMINAL_ACCESSORY_REPEAT_DELAY_MS
} from './orca/terminal-accessory-repeat'
import { releaseTerminalCreateLock } from './orca/terminal-create-lock'
import type { BridgeTerminalKeyId, TerminalInput } from './orca/bridge-terminal-key'

// Kept only for the lifetime of the signed-in workspace. Never replay input.
type Command = { input?: string; sending?: boolean; error?: string }
export function useTerminalMemory() {
  const sessions = useRef(new Map<string, string>())
  const [commands, setCommands] = useState(new Map<string, Command>())
  function update(url: string, patch: Command) {
    setCommands((old) => new Map(old).set(url, { ...old.get(url), ...patch }))
  }
  return { sessions: sessions.current, commands, update }
}
type TerminalMemory = ReturnType<typeof useTerminalMemory>
type Session = { id: string; title: string }
type Output = { text: string; cursor: string; reset?: boolean }

// Keep scrollback bounded even for sessions with continuously streaming output.
// Treat terminal data as text, never as markup, links or clipboard instructions.
function renderText(raw: string) {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const value = line.replace(/\r$/, '')
      return value.slice(value.lastIndexOf('\r') + 1)
    })
    .join('\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
}
function Console({ url, memory }: { url: string; memory: TerminalMemory }) {
  const { client, network, workspace, guarded } = useMobile()
  const { input = '', sending = false, error } = memory.commands.get(url) ?? {}
  const edit = (input: string) => memory.update(url, { input })
  const [readError, report] = useState('')
  const [text, setText] = useState('')
  const [ready, connected] = useState(false)
  const box = useRef<HTMLPreElement>(null)
  const follow = useRef(true)
  const locked = useRef(false)
  const active = useRef(true)
  const repeat = useMemo(() => createTerminalAccessoryRepeatController<TerminalInput>(), [])
  const writable = network === 'online' && ready && workspace.role !== 'guest'
  useEffect(() => {
    active.current = true
    const cancel = () => repeat.cancel()
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      active.current = false
      cancel()
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [repeat])
  useEffect(() => {
    if (network !== 'online') {
      connected(false)
      return
    }
    let cursor: string | undefined, timer: number
    const controller = new AbortController()
    async function read() {
      let delay = 650
      try {
        if (document.hidden) {
          delay = 1500
          return
        }
        const chunk = await client.request<Output>(
          url + (cursor === undefined ? '' : '?cursor=' + encodeURIComponent(cursor)),
          { signal: controller.signal }
        )
        if (controller.signal.aborted) return
        if (cursor === undefined || chunk.reset || chunk.text) {
          const reset = cursor === undefined || chunk.reset
          setText((old) => ((reset ? '' : old) + chunk.text).slice(-256 * 1024))
        }
        cursor = chunk.cursor
        connected(true)
        report('')
      } catch (e) {
        if (!controller.signal.aborted) {
          if ([401, 403, 404].includes((e as { status?: number })?.status ?? 0)) {
            setText('')
            edit('')
          }
          report(message(e))
          connected(false)
        }
        delay = 3500
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(read, delay)
      }
    }
    void read()
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [url, client, network])
  useEffect(() => {
    if (box.current && follow.current) box.current.scrollTop = box.current.scrollHeight
  }, [text])
  async function send(body: TerminalInput) {
    if (
      !writable ||
      sending ||
      locked.current ||
      !active.current ||
      client.state !== 'online' ||
      document.hidden ||
      document.querySelector('dialog[open]')
    )
      return false
    locked.current = true
    memory.update(url, { sending: true, error: '' })
    try {
      const sent = await guarded(url + '/input', body)
      if ('text' in body) edit('')
      follow.current = true
      return sent
    } catch (e) {
      memory.update(url, { error: message(e) })
      return false
    } finally {
      locked.current = false
      memory.update(url, { sending: false })
    }
  }
  const sender = createTerminalAccessoryRepeatSender<TerminalInput>(
    url,
    (handle) => handle === url && active.current,
    async (body, _, current) => current() && send(body)
  )
  function arrow(key: 'arrowUp' | 'arrowDown') {
    return (
      <button
        disabled={!writable}
        aria-label={key === 'arrowUp' ? '↑' : '↓'}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          e.currentTarget.setPointerCapture(e.pointerId)
          repeat.start({ key }, sender, TERMINAL_ACCESSORY_REPEAT_DELAY_MS)
        }}
        onLostPointerCapture={repeat.stop}
        onPointerUp={repeat.stop}
        onPointerCancel={repeat.cancel}
        onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => {
          if (e.detail === 0) void send({ key })
        }}
      >
        {key === 'arrowUp' ? <ArrowUp /> : <ArrowDown />}
      </button>
    )
  }
  return (
    <>
      <pre
        ref={box}
        tabIndex={0}
        aria-label="터미널 출력"
        onScroll={(e) => {
          const n = e.currentTarget
          follow.current = n.scrollHeight - n.scrollTop - n.clientHeight < 36
        }}
      >
        {renderText(text)}
        {ready && <i />}
      </pre>
      {(error || readError) && <p role="alert">{error || readError}</p>}
      {workspace.role === 'guest' ? (
        <p className="quiet">게스트는 터미널 입력을 보낼 수 없어요.</p>
      ) : (
        <>
          <div className="keys">
            <button disabled={!writable || sending} onClick={() => send({ key: 'ctrlC' })}>
              Ctrl+C
            </button>
            <button disabled={!writable || sending} onClick={() => send({ key: 'tab' })}>
              Tab
            </button>
            {arrow('arrowUp')}
            {arrow('arrowDown')}
          </div>
          <form
            className="row command"
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault()
              if (input.trim()) void send({ text: input, enter: true })
            }}
          >
            <span>❯</span>
            <input
              className="grow"
              aria-label="명령 입력"
              placeholder="명령 입력"
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              maxLength={4096}
              value={input}
              disabled={!writable}
              readOnly={sending}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                const key: BridgeTerminalKeyId | undefined =
                  e.ctrlKey &&
                  e.key === 'c' &&
                  e.currentTarget.selectionStart === e.currentTarget.selectionEnd
                    ? 'ctrlC'
                    : e.key === 'ArrowUp'
                      ? 'arrowUp'
                      : e.key === 'ArrowDown'
                        ? 'arrowDown'
                        : undefined
                if (key) {
                  e.preventDefault()
                  void send({ key })
                }
              }}
            />
            <button
              className="round send"
              aria-label="명령 전송"
              disabled={!writable || sending || !input.trim()}
            >
              <CornerDownLeft />
            </button>
          </form>
        </>
      )}
    </>
  )
}

export function Terminal({ id, memory }: { id: string; memory: TerminalMemory }) {
  const { client, workspace, network } = useMobile()
  const root = projectPath(workspace.id, id) + '/terminal/sessions'
  const sessions = useData<Session[]>(workspace.role === 'owner' ? root : null)
  const [picked, setPicked] = useState(memory.sessions.get(root) ?? '')
  function select(next: string) {
    memory.sessions.set(root, next)
    setPicked(next)
  }
  const [error, show] = useState('')
  const [creating, setCreating] = useState(false)
  const creatingTerminalRef = useRef<string | null>(null)
  const selected = picked ? sessions.data?.find((s) => s.id === picked) : sessions.data?.[0]
  useEffect(() => {
    if (!picked && selected) select(selected.id)
  }, [selected, picked])
  if (workspace.role !== 'owner')
    return (
      <p className="quiet" role="alert">
        연결된 소유자만 터미널을 사용할 권한이 있어요.
      </p>
    )
  async function create() {
    if (creatingTerminalRef.current) return
    const lock = (creatingTerminalRef.current = crypto.randomUUID())
    setCreating(true)
    show('')
    try {
      const created = await client.request<Session>(root, post())
      select(created.id)
      sessions.refresh()
    } catch (e) {
      show(message(e))
    } finally {
      releaseTerminalCreateLock({ creatingTerminalRef, setCreating }, lock)
    }
  }
  return (
    <section className="terminal stack fill">
      <div className="row">
        <TerminalSquare />
        {sessions.data?.length ? (
          <select
            className="grow"
            value={selected?.id ?? ''}
            aria-label="원격 세션"
            onChange={(e) => select(e.target.value)}
          >
            {!selected && (
              <option disabled value="">
                원격 세션 선택
              </option>
            )}
            {sessions.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        ) : (
          <b className="grow">원격 세션</b>
        )}
        <button className="round" aria-label="세션 새로고침" onClick={sessions.refresh}>
          <RefreshCw />
        </button>
        <button
          className="round"
          aria-label="새 세션"
          onClick={create}
          disabled={creating || network !== 'online' || !sessions.data}
        >
          <Plus />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!sessions.data ? (
        <Failed {...sessions} />
      ) : !selected ? (
        <p className="quiet">
          {sessions.data.length
            ? '기존 세션이 종료됐어요. 다른 세션을 선택하세요.'
            : '연결할 원격 세션이 없어요.'}
        </p>
      ) : (
        <Console key={selected.id} memory={memory} url={root + '/' + encodeURIComponent(selected.id)} />
      )}
    </section>
  )
}
