import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The files of a character, just enough to be taken for one. */
export function resources(handle: string) {
  const state = { expression: 'shy', motion: 'waves' }
  const manifest = {
    handle,
    displayName: handle,
    live2d: {
      modelJsonPath: '/data/characters/' + handle + '/model3.json',
      idleMotion: 'Idle',
      lipSyncParam: 'ParamMouthOpenY'
    },
    voice: { provider: 'local-tts', voiceId: 'fixture', speed: 1, pitch: 0 },
    personaPrompt: 'Test',
    emotionMap: { neutral: state, happy: state, alert: state, thinking: state, apologetic: state }
  }
  // Only boundary-test bytes. The real render test requires a separately mounted package.
  return {
    'manifest.json': JSON.stringify(manifest),
    'model3.json': JSON.stringify({
      Version: 3,
      FileReferences: { Moc: 'model.moc3', Textures: ['face.png'] }
    }),
    'model.moc3': 'MOC3 test marker',
    'face.png': 'example'
  }
}

/** Puts them where the user would. */
export async function mountCharacter(dataRoot: string, handle: string) {
  const folder = join(dataRoot, 'characters', handle)
  await mkdir(folder, { recursive: true })
  for (const [name, text] of Object.entries(resources(handle))) await writeFile(join(folder, name), text)
}
