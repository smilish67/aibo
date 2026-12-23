import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Puts the stand-in for an installed voice into someone's home folder. See stand-in-voice.cjs. */
export async function fakeVoice(home: string) {
  const folder = join(home, 'projects/amadeus')
  const script = JSON.stringify(join(import.meta.dirname, 'stand-in-voice.cjs'))
  await mkdir(join(folder, '.venv/bin'), { recursive: true })
  await mkdir(join(folder, '.models/voice/kurisu'), { recursive: true })
  await writeFile(join(folder, '.models/voice/kurisu/config.json'), '{}')
  await writeFile(join(folder, '.venv/bin/python'), `#!${process.execPath}\nrequire(${script})\n`, {
    mode: 0o700
  })
  return folder
}
