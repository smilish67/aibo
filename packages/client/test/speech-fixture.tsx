import '@aibo/words/test/page'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useSpeech } from '../src/speech.ts'

function Probe() {
  const speech = useSpeech('fixture')
  useEffect(() => {
    Object.assign(window, { speech })
  }, [speech])
  return <button onClick={speech.stop}>{speech.caption || 'Stop'}</button>
}

const root = createRoot(document.body)
Object.assign(window, { dispose: () => root.unmount() })
root.render(<Probe />)
