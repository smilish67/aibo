import React, { useId, useRef, useState } from 'react'
import { CharacterManifest, Emotion } from '@aibo/protocol'
import { Download, Play, Upload } from 'lucide-react'

type MotionMap = CharacterManifest['emotionMap']
type Options = { expressions: string[]; motions: string[] }
export type Catalog = Options & { bindings: Options; textures: number; missingRuntime: string[] }
export const emotions = {
  neutral: '평소',
  thinking: '생각 중',
  alert: '알림',
  happy: '기쁨',
  apologetic: '미안함'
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
        '이 모델의 표정과 모션으로 만든 다섯 감정의 JSON 파일을 선택하세요. 기존 설정을 유지했습니다.'
      )
    }
  }
  return (
    <fieldset disabled={disabled}>
      <legend>감정별 표정과 모션</legend>
      {catalog && (
        <p>
          모델에 표정 {catalog.expressions.length}개와 모션 그룹 {catalog.motions.length}개가 있습니다.
          목록에는 패키지의 기본 설정도 포함됩니다.
        </p>
      )}
      {keys.map((k) => (
        <datalist key={k} id={id + k}>
          {allowed?.[k].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      ))}
      <div className="studio-map studio-captions" aria-hidden>
        <span>미리보기</span>
        <span>표정</span>
        <span>모션</span>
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
              aria-label={emotions[key] + (k === 'motion' ? ' 모션' : ' 표정')}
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
          목록에 없는 이름은 재생을 확인할 수 없습니다. 감정 설정을 저장할 때는 목록의 이름을 사용하세요.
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
            감정 설정 저장
          </button>
          <button onClick={() => picker.current?.click()}>
            <Upload size={14} />
            감정 설정 불러오기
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
