import { useEffect, useRef, useState } from 'react'
import { Check, ExternalLink, FilePlus2, LoaderCircle } from 'lucide-react'
import type { AiboClient } from '@aibo/protocol'
import { tr } from '@aibo/words'

/** The pages the studio points to. They open in the person's own browser. */
export type StudioPage = 'live2d-samples' | 'pixi' | 'live2d-core' | 'live2d-display'
const parts: [file: string, page: StudioPage][] = [
  ['pixi.min.js', 'pixi'],
  ['live2dcubismcore.min.js', 'live2d-core'],
  ['pixi-live2d-display-cubism4.min.js', 'live2d-display']
]

/** What draws and moves a Live2D model belongs to others and isn't in the download of Aibo. As long as
 * some of it is missing, this says what, where to get it and takes it in. */
export function RuntimeFiles({
  client,
  path,
  open,
  complete
}: {
  client: AiboClient
  path: string
  open: (page: StudioPage) => void
  complete: () => void
}) {
  const [missing, set] = useState<string[]>()
  const [busy, work] = useState(false)
  const [said, tell] = useState('')
  const chooser = useRef<HTMLInputElement>(null)
  const latest = useRef(complete)
  latest.current = complete
  function take(files: string[]) {
    set((before) => {
      if (before?.length && !files.length) queueMicrotask(() => latest.current())
      return files
    })
  }
  useEffect(() => {
    let gone = false
    const look = () =>
      void client.request<{ missing: string[] }>(path).then(
        (found) => !gone && take(found.missing),
        () => {}
      )
    look()
    // Somebody may put them into the folder by hand.
    window.addEventListener('focus', look)
    return () => {
      gone = true
      window.removeEventListener('focus', look)
    }
  }, [client, path])
  async function add(files: File[]) {
    const form = new FormData()
    for (const file of files) form.append('file', file)
    work(true)
    tell('')
    try {
      const { missing, strange } = await client.request<{ missing: string[]; strange: number }>(path, {
        method: 'POST',
        body: form
      })
      if (strange)
        tell(
          tr('{strange} {strange/file is/files are} something else. Open the page again and save it.', {
            strange
          })
        )
      take(missing)
    } catch {
      tell(tr("Couldn't add the files. Please try again."))
    } finally {
      work(false)
    }
  }
  if (!missing?.length) return null
  return (
    <section className="studio-parts" aria-label={tr('Files that move the character')}>
      <h3>{tr('Files that move the character')}</h3>
      <p>
        {tr(
          'They come from Pixi and Live2D, under their own terms. Open each one, save it with Ctrl+S, then add all three here.'
        )}
      </p>
      <div>
        {parts.map(([file, page]) => (
          <button key={file} disabled={!missing.includes(file)} onClick={() => open(page)}>
            <span>{file}</span>
            {missing.includes(file) ? (
              <small>
                {tr('Get')}
                <ExternalLink />
              </small>
            ) : (
              <Check aria-label={tr('Already here')} />
            )}
          </button>
        ))}
      </div>
      <button disabled={busy} onClick={() => chooser.current?.click()}>
        {busy ? <LoaderCircle /> : <FilePlus2 />}
        {tr('Add the saved files')}
      </button>
      <input
        ref={chooser}
        type="file"
        hidden
        multiple
        accept=".js,.txt,text/javascript"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = ''
          if (files.length) void add(files)
        }}
      />
      {said && <p role="alert">{said}</p>}
    </section>
  )
}
