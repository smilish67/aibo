import '@aibo/words/test/page'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Portrait, type Character, type PortraitProps } from '../src/portrait.tsx'

const root = createRoot(document.getElementById('root')!)
const none = { expression: 'neutral', motion: 'Idle' }

function show(handle: string | null, props: Partial<PortraitProps> = {}) {
  const character: Character | null = handle
    ? {
        id: handle,
        active: true,
        manifest: {
          handle,
          displayName: '테스트',
          personaPrompt: '',
          live2d: {
            modelJsonPath: '/data/characters/' + handle + '/model.json',
            idleMotion: 'Idle',
            lipSyncParam: 'Jaw'
          },
          voice: { provider: 'test', voiceId: 'test', pitch: 0, speed: 1 },
          emotionMap: {
            neutral: none,
            thinking: none,
            alert: none,
            happy: { ...none, expression: 'Smile' }
          }
        }
      }
    : null
  root.render(
    <Portrait
      workspaceId="test"
      character={character}
      className="portrait"
      crop="bust"
      onReady={() => {
        document.body.dataset.ready = String(Number(document.body.dataset.ready ?? 0) + 1)
      }}
      onStats={(stats) => {
        document.body.dataset.stats = JSON.stringify(stats)
      }}
      {...props}
    />
  )
}

Object.assign(window, { show })
document.querySelector('button')!.onclick = () =>
  show('one', { activity: 'guiding', lookAt: { x: -1, y: -1 } })
show(null)
