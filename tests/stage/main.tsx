import '@aibo/words/test/page'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Portrait, type Character } from '../../packages/client/src/portrait.tsx'
import type { VoiceFrame } from '@aibo/protocol'
import { CharacterStudio, WorkspaceClient } from '@aibo/client'

const workspaceId = location.search.slice(1)
const root = createRoot(document.getElementById('root')!)
const load = async () => {
  const [character] = (await (
    await fetch('/api/workspaces/' + workspaceId + '/characters')
  ).json()) as Character[]
  const show = (rms: number) =>
    root.render(
      <Portrait
        className="stage"
        workspaceId={workspaceId}
        character={character}
        frame={
          {
            type: 'voice:frame',
            seq: 1,
            tsMs: 0,
            sessionId: 'sample',
            viseme: 'AA',
            rms,
            emotion: rms ? 'happy' : 'neutral',
            captionDelta: ''
          } as VoiceFrame
        }
        onStats={(stats) => {
          document.body.dataset.stats = JSON.stringify(stats)
        }}
      />
    )
  show(0)
  document.addEventListener('click', () => show(0.42))
}
if (location.hash === '#studio') {
  root.render(
    <CharacterStudio client={new WorkspaceClient(workspaceId, 'fixture')} workspaceId={workspaceId} />
  )
} else void load()
