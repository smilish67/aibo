import { lazy, Suspense, useEffect, useState } from 'react'
import { LoaderCircle, UserRound } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { Area } from '../area-store'
import { readMedia, type Media } from './assets'
import type { MotionInput } from './motion-playback'

const VrmStage = lazy(() => import('./VrmStage'))
export type Mood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy'

type Props = MotionInput & {
  area: Area
  modelId?: string
  preview?: Media
  name: string
  mood: Mood
  intensity?: number
  compact?: boolean
}

function Picture({ blob, name }: { blob: Blob; name: string }) {
  const [url, show] = useState<string>()
  useEffect(() => {
    const path = URL.createObjectURL(blob)
    show(path)
    return () => URL.revokeObjectURL(path)
  }, [blob])
  return url ? (
    <img alt={name} draggable={false} className="h-full w-full object-contain" src={url} />
  ) : null
}

function Face({ area, name, modelId, preview, mood, intensity = 0, compact, ...motion }: Props) {
  const t = useTranslate()
  const file = area.files.find((f) => f.id === modelId)
  const [saved, setMedia] = useState<Media>()
  const media = preview ?? saved
  const [loaded, ready] = useState(false)
  const [failed, fail] = useState(false)
  useEffect(() => {
    if (preview || !file) {
      return
    }
    let active = true
    void readMedia(area.id, file).then(
      (result) => {
        if (active) {
          setMedia(result)
        }
      },
      () => {
        if (active) {
          fail(true)
        }
      }
    )
    return () => {
      active = false
    }
  }, [area.id, file, preview])
  if (!modelId) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-muted-foreground">
        <UserRound className={compact ? 'size-7' : 'size-12'} />
        {!compact && (
          <span className="text-sm">
            {t('aibo.cast_empty_face', 'Choose a VRM model or an image.')}
          </span>
        )}
      </div>
    )
  }
  if (failed || (!file && !preview)) {
    return (
      <div
        role="alert"
        className="flex h-full items-center justify-center px-3 text-xs text-muted-foreground text-center"
      >
        {compact
          ? t('aibo.cast_asset_check', 'Check appearance')
          : preview
            ? t(
                'aibo.cast_preview_failed',
                'Cannot preview this file. Check the file and WebGL support.'
              )
            : t(
                'aibo.cast_failed',
                'Cannot show this file. Check the copy in Files and WebGL support.'
              )}
      </div>
    )
  }
  return (
    <>
      {media?.kind === 'image' ? (
        <Picture blob={media.blob} name={name} />
      ) : (
        <>
          {media && (
            <Suspense fallback={null}>
              <VrmStage
                {...motion}
                blob={media.blob}
                name={name}
                mood={mood}
                intensity={intensity}
                onError={() => fail(true)}
                onReady={() => ready(true)}
              />
            </Suspense>
          )}
          {!loaded && (
            <div className="absolute inset-0 flex items-center justify-center text-muted-foreground pointer-events-none">
              <LoaderCircle
                className="size-5 animate-spin"
                aria-label={t('aibo.cast_loading', 'Opening model…')}
              />
            </div>
          )}
        </>
      )}
    </>
  )
}

export function CharacterFace(props: Props) {
  return (
    <div className="relative size-full min-h-0 min-w-0 overflow-hidden">
      <Face key={JSON.stringify([props.area.id, props.modelId])} {...props} />
    </div>
  )
}
