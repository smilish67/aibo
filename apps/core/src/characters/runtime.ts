import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** What draws and moves a Live2D model. It is not part of Aibo, so whoever brings a character brings it too.
 * Which of the three a file is stands in the file, whatever the browser called it when it was saved. */
const files: Record<string, (text: string) => boolean> = {
  'pixi.min.js': (text) => /^\/\*!\s+\* pixi\.js - v6\./.test(text),
  'live2dcubismcore.min.js': (text) => text.slice(0, 200).includes('Live2D Cubism Core'),
  // The edition for every kind of model asks for one more file, which nobody can get any more.
  'pixi-live2d-display-cubism4.min.js': (text) =>
    text.includes('Cubism4InternalModel') && !text.includes('Cubism2InternalModel')
}
export const runtimeFiles = Object.keys(files)

/** Puts one of them where it is looked for. False when it is something else. */
export async function addRuntime(root: string, content: Buffer) {
  const text = content.toString('utf8')
  // A web page about one of them holds the same words and draws nothing.
  const page = text.trimStart().startsWith('<')
  const name = page ? undefined : runtimeFiles.find((n) => files[n](text))
  if (!name) return false
  const folder = join(root, 'runtime')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const draft = join(folder, '.' + randomUUID())
  try {
    await writeFile(draft, content, { mode: 0o600, flag: 'wx' })
    await rename(draft, join(folder, name))
  } finally {
    await rm(draft, { force: true })
  }
  return true
}
