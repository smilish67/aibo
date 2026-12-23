import React, { useId, useRef, useState } from 'react'
import { CharacterManifest, Emotion } from '@aibo/protocol'
import { Download, Play, Upload } from 'lucide-react'
import { tr } from '@aibo/words'

type MotionMap = CharacterManifest['emotionMap']
type Options = { expressions: string[]; motions: string[] }
export type Catalog = Options & { bindings: Options; textures: number; missingRuntime: string[] }
export const emotions = {
  neutral: tr('Neutral'),
  thinking: tr('Thinking'),
  alert: tr('Alert'),
  happy: tr('Happy'),
  apologetic: tr('Sorry')
}

export function complete(map: MotionMap) {
  return { ...map, apologetic: map.apologetic ?? map.neutral }
}

function choices(catalog: Catalog) {
  return {
    expression: [...new Set([...catalog.expressions, ...catalog.bindings.expressions])],
    motion: [...new Set([...catalog.motions, ...catalog.bindings.motions])]
  }
}

export function compatible(map: MotionMap, catalog: Catalog) {
  const allowed = choices(catalog)
  return Object.values(complete(map)).every(
    (pair) => allowed.expression.includes(pair.expression) && allowed.motion.includes(pair.motion)
  )
}

export function Bindings({
  manifest,
  catalog,
  emotion,
  preview,
  edit,
  disabled
}: {
  manifest: CharacterManifest
  catalog?: Catalog
  emotion: Emotion
  preview: (key: Emotion, replay?: boolean, reveal?: boolean) => void
  edit: (map: MotionMap) => void
  disabled: boolean
}) {
  const map = complete(manifest.emotionMap)
  const id = useId()
  const picker = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const allowed = catalog ? choices(catalog) : null
  const known = catalog && compatible(map, catalog)
  const keys = ['expression', 'motion'] as const
  async function load(file: File) {
    try {
      if (!catalog || file.size > 16384) throw Error()
      const data = CharacterManifest.shape.emotionMap.required().parse(JSON.parse(await file.text()))
      if (!compatible(data, catalog)) throw Error()
      edit(data)
      preview(emotion, true)
      setError('')
    } catch {
      setError(
        tr(
          "Choose a JSON file with five moods made from this model's expressions and motions. The old settings were kept."
        )
      )
    }
  }
  return (
    <fieldset disabled={disabled}>
      <legend>{tr('Expression and motion for each mood')}</legend>
      {keys.map((k) => (
        <datalist key={k} id={id + k}>
          {allowed?.[k].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      ))}
      <div className="studio-map studio-captions" aria-hidden>
        <span>{tr('Preview')}</span>
        <span>{tr('Expression')}</span>
        <span>{tr('Motion')}</span>
      </div>
      {Emotion.options.map((key) => (
        <div className="studio-map" key={key}>
          <button aria-pressed={emotion === key} onClick={() => preview(key, true, true)}>
            <Play size={12} />
            {emotions[key]}
          </button>
          {keys.map((k) => (
            <input
              key={k}
              aria-label={emotions[key] + (k === 'motion' ? ' ' + tr('Motion') : ' ' + tr('Expression'))}
              aria-invalid={allowed ? !allowed[k].includes(map[key][k]) : undefined}
              list={id + k}
              maxLength={200}
              value={map[key][k]}
              onFocus={(e) => {
                e.currentTarget.dataset.start = e.currentTarget.value
                preview(key)
              }}
              onBlur={(e) => {
                if (e.currentTarget.dataset.start !== e.currentTarget.value) preview(key, true)
              }}
              onChange={(e) => edit({ ...map, [key]: { ...map[key], [k]: e.target.value } })}
            />
          ))}
        </div>
      ))}
      {catalog && !known && (
        <p>
          {tr(
            "A name that isn't in the list can't be played for a check. Use names from the list when you save the moods."
          )}
        </p>
      )}
      {catalog && (
        <div className="studio-row">
          <button
            disabled={!known}
            onClick={() => {
              const link = document.createElement('a')
              link.href = URL.createObjectURL(
                new Blob([JSON.stringify(map, null, 2)], { type: 'application/json' })
              )
              link.download = manifest.handle + '.emotions.json'
              link.click()
              setTimeout(() => URL.revokeObjectURL(link.href), 1000)
            }}
          >
            <Download size={14} />
            {tr('Save moods to a file')}
          </button>
          <button onClick={() => picker.current?.click()}>
            <Upload size={14} />
            {tr('Load moods from a file')}
          </button>
          <input
            hidden
            type="file"
            accept=".json,application/json"
            ref={picker}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void load(file)
              event.target.value = ''
            }}
          />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  )
}
