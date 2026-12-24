import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import {
  Along,
  acceptLine,
  answerView,
  isAboutKeeping,
  isNews,
  noted,
  projectPath,
  type ViewLine,
  type ViewMessage
} from '@aibo/client'
import { tr } from '@aibo/words'
import type { Card } from './board'
import { Quiet, useHost, useLatest, useRead } from './host'

// What a page may turn into elements is checked by the browser itself, see alone.ts. Before Safari 26
// it doesn't, and a view could say outside what it holds.
const closes = 'trustedTypes' in window

/** A screen Aibo built, over the whole phone. What it may ask is in view-line.ts. */
export default function View({ project, id }: { project: string; id: string }) {
  const host = useHost()
  const { client, workspace, back, root } = host
  const base = projectPath(workspace.id, project)
  const read = useRead<Card>(client, base + '/pages/' + encodeURIComponent(id), ['board:changed'])
  const frame = useRef<HTMLIFrameElement>(null)
  const line = useRef<ViewLine>(undefined)
  const [problem, fail] = useState(false)
  const latest = useLatest(host)
  const address = base + '/views/' + id
  useEffect(() => {
    const listen = ({ data, source, ports: [port] }: MessageEvent) => {
      if (data?.aibo !== 'line' || !port) return
      if (source !== frame.current?.contentWindow) return port.close()
      acceptLine({ client, base: address }, String(data.key)).then(
        (ok) => {
          if (!ok) return port.close()
          line.current?.port.close()
          const own: ViewLine = { port, view: id }
          line.current = own
          port.onmessage = ({ data }: MessageEvent<ViewMessage>) => receive(own, data)
        },
        () => port.close()
      )
    }
    function receive(own: ViewLine, message: ViewMessage) {
      if (!message || typeof message.type !== 'string') return
      noted(own, message)
      if (message.id === undefined)
        return message.type === 'problem' && !isAboutKeeping(message) && fail(true)
      const { say, go, show, notify, run, workspace } = latest.current
      const answer = answerView(
        {
          client,
          root,
          base: address,
          projectId: project,
          writable: workspace.role !== 'guest',
          ask(text) {
            say(text, { label: '', ids: [id] })
            go('aibo')
          },
          open(target) {
            if ('url' in target) window.open(target.url, '_blank', 'noopener,noreferrer')
            else if ('issue' in target) go('issues', { at: 'issue', id: target.issue })
            else
              show({ kind: 'document', projectId: project, id: target.document, label: tr('Document') })
          },
          changed: (issue, undo) =>
            notify(
              tr('Changed issue {issueKey}.', { issueKey: issue.issueKey }),
              () => void run(undo, tr('Undone.'))
            )
        },
        message,
        own
      )
      answer.then(
        (value) => own.port.postMessage({ id: message.id, value }),
        (error) =>
          own.port.postMessage({
            id: message.id,
            error: error instanceof Error ? error.message : tr("That didn't work.")
          })
      )
    }
    window.addEventListener('message', listen)
    return () => {
      window.removeEventListener('message', listen)
      const last = line.current
      line.current = undefined
      // What was entered right before is still on its way.
      setTimeout(() => last?.port.close(), 5000)
    }
  }, [client, root, address, project, id, latest])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const off = client.subscribe((e) => {
      if (!line.current || !isNews(line.current, e)) return
      clearTimeout(timer)
      timer = setTimeout(() => line.current?.port.postMessage({ type: 'changed' }), 250)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [client])
  const { data } = read
  return (
    <section className="view" aria-label={data?.title ?? tr('View')}>
      <header>
        <h1>{data?.title}</h1>
        <Along id={id} project={project} />
        <button className="icon" aria-label={tr('Close')} onClick={back}>
          <X />
        </button>
      </header>
      <Quiet read={read}>
        {problem && <p className="fault">{tr('Something went wrong in this view.')}</p>}
        {closes ? (
          <iframe
            ref={frame}
            key={data?.version}
            title={data?.title}
            src={address + '/' + data?.version}
            sandbox="allow-scripts allow-forms"
          />
        ) : (
          <p className="fault">
            {tr('This needs a newer browser. Update your phone, or open it on your PC.')}
          </p>
        )}
      </Quiet>
    </section>
  )
}
