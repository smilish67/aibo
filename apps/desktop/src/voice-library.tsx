import { useEffect, useState } from 'react'
import { FolderOpen, RefreshCw, Download } from 'lucide-react'
import { post } from '@aibo/client'
import type { FolderSelection } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { failure, Group, useHost } from './shared'

type Model = { file: string; size: number; language: string; speakers: number }
type Status = {
  python: string | null
  ready: boolean
  installing: boolean
  installed: (Model & { id: string })[]
}
type Found = { directory: FolderSelection; found: Model[]; skipped: number }
const changed = () => window.dispatchEvent(new Event('aibo-voices-changed'))
const describe = (m: Model) =>
  [
    m.language,
    tr('{speakers} {speakers/speaker/speakers}', { speakers: m.speakers }),
    (m.size / 1048576).toFixed(1) + ' MB'
  ].join(' · ')

export function VoiceLibrary() {
  const { client, root } = useHost()
  const [state, show] = useState<Status>()
  const [voices, list] = useState<string[]>()
  const [scan, details] = useState<Found>()
  const [job, work] = useState('')
  const [message, report] = useState('')
  const [rev, refresh] = useState(0)
  const [loadError, loadFailed] = useState('')
  const [voiceError, voicesFailed] = useState(false)
  const url = root + '/desktop/voices'
  useEffect(() => {
    const ctrl = new AbortController()
    const { signal } = ctrl
    loadFailed('')
    voicesFailed(false)
    const load = async () => {
      const value = await client.request<Status>(url, { signal })
      if (!signal.aborted) show(value)
    }
    void load().catch((e) => {
      if (signal.aborted) return
      show(undefined)
      details(undefined)
      loadFailed(failure(e))
    })
    void client.request<{ voices: string[] }>(root + '/voice/health', { signal }).then(
      (v) => {
        if (!signal.aborted)
          list(
            v.voices
              .filter((name) => name.startsWith('Windows · '))
              .map((name) => name.slice('Windows · '.length))
          )
      },
      () => {
        if (signal.aborted) return
        list(undefined)
        voicesFailed(true)
      }
    )
    return () => ctrl.abort()
  }, [client, url, rev])
  useEffect(() => {
    if (!state?.installing || job) return
    const timer = setTimeout(() => refresh((n) => n + 1), 3000)
    return () => clearTimeout(timer)
  }, [state, job])
  async function run(label: string, action: () => Promise<string>) {
    if (job) return
    work(label)
    report('')
    try {
      report(await action())
    } catch (e) {
      report(failure(e))
    } finally {
      work('')
    }
  }
  function setup() {
    void run(tr('Downloading the Piper engine…'), async () => {
      const status = await client.request<Status>(url + '/setup', post())
      show(status)
      if (!status.ready) return tr("Can't start Piper. Refresh the list.")
      changed()
      if (scan?.found.length) return tr('Piper is installed. Now install the model you checked.')
      return tr('Piper is installed. Choose the folder with your voice files.')
    })
  }
  async function pick() {
    const directory = await window.aiboPC?.pickDirectory('voice')
    if (!directory) return ''
    details(undefined)
    const data = await client.request<Omit<Found, 'directory'>>(url + '/inspect', post(directory))
    details({ ...data, directory })
    return data.found.length
      ? ''
      : tr('Found no matching model in this folder. Check the .onnx and .onnx.json files.')
  }
  function install(directory: FolderSelection, name: string) {
    void run(tr('Copying and checking the voice model…'), async () => {
      const { installed } = await client.request<{ installed: boolean }>(
        url + '/import',
        post({ name, directory })
      )
      changed()
      refresh((n) => n + 1)
      details((old) => (old ? { ...old, found: old.found.filter((m) => m.file !== name) } : undefined))
      return installed
        ? tr('Installed. Choose the speaker in the character studio and listen to it.')
        : tr('This model is already installed.')
    })
  }
  return (
    <div className="pc-voices" style={{ overflowWrap: 'anywhere' }}>
      <Group title={tr('Installed voices')}>
        {voices?.map((name) => (
          <div className="pc-voice" key={name}>
            <span>{name}</span>
            <small>Windows</small>
          </div>
        ))}
        {state?.installed.map((model) => (
          <div className="pc-voice" key={model.id}>
            <span>
              {model.file}
              <small>{describe(model)}</small>
            </span>
            <small>Piper · {model.id}</small>
          </div>
        ))}
        {loadError && (
          <p className="pc-none" role="alert">
            {loadError}
          </p>
        )}
        {voiceError && (
          <p className="pc-none" role="alert">
            {tr("Couldn't check the Windows voices. Refresh the list.")}
          </p>
        )}
        {(!voices || !state) && !loadError && !voiceError && (
          <p className="pc-none">{tr('Looking for voices on this PC…')}</p>
        )}
        {state && voices && !state.installed.length && !voices.length && (
          <p className="pc-none">{tr('No voices are installed on this PC.')}</p>
        )}
        <button
          type="button"
          title={tr('Refresh the list')}
          disabled={!!job}
          onClick={() => {
            report('')
            refresh((n) => n + 1)
            changed()
          }}
        >
          <RefreshCw />
          {tr('Look again')}
        </button>
      </Group>
      {state && (
        <Group>
          <details open={!!scan || !!state.installing || !!job || undefined}>
            <summary>{tr('Import my own voice model')}</summary>
            <div className="d-stack">
              <small>
                {tr(
                  'Put the .onnx file of a Piper model you are allowed to use and its .onnx.json settings file of the same name into one folder. It is only used on this PC.'
                )}
              </small>
              {!state.ready && !state.python && (
                <p>
                  {tr(
                    'Install Python 3.10–3.13 for Windows (64-bit) in its usual place, then refresh the list.'
                  )}
                </p>
              )}
              {!state.ready && state.python && (
                <>
                  <small>
                    {tr(
                      "Found Python {python}. About 70 MB is downloaded from PyPI into a folder of Aibo's own.",
                      { python: state.python }
                    )}
                  </small>
                  <button type="button" disabled={!!job || state.installing} onClick={setup}>
                    <Download />
                    {state.installing ? tr('Installing Piper…') : tr('Install Piper engine')}
                  </button>
                </>
              )}
              {window.aiboPC && (
                <button
                  disabled={!!job}
                  type="button"
                  onClick={() => void run(tr('Checking the model…'), pick)}
                >
                  <FolderOpen />
                  {tr('Choose model folder')}
                </button>
              )}
              {scan && (
                <>
                  <small title={scan.directory.path} className="d-truncate">
                    {scan.directory.path}
                  </small>
                  {!!scan.found.length && !state.ready && (
                    <small>
                      {tr(
                        'The files and settings are fine. The Piper engine is needed to install and play the model.'
                      )}
                    </small>
                  )}
                  {scan.found.map((model) => (
                    <div className="pc-voice" key={model.file}>
                      <span>
                        {model.file}
                        <small>{describe(model)}</small>
                      </span>
                      <button
                        type="button"
                        disabled={!!job || !state.ready}
                        onClick={() => install(scan.directory, model.file)}
                      >
                        {tr('Install')}
                      </button>
                    </div>
                  ))}
                  {!!scan.skipped && (
                    <small>
                      {tr(
                        "Left out {skipped} {skipped/file/files} that aren't supported or whose settings can't be read.",
                        { skipped: scan.skipped }
                      )}
                    </small>
                  )}
                </>
              )}
            </div>
          </details>
        </Group>
      )}
      {(job || message) && <small role="status">{job || message}</small>}
    </div>
  )
}
