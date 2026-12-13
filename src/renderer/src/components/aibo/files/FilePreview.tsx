import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, Repeat } from 'lucide-react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { encodeBase64Bytes } from '@/lib/base64-bytes'
import { cn } from '@/lib/class-names'
import { playableBrowserMediaMimeType } from '../../../../../shared/file-preview/media-mime-types'
import {
  assertRasterImagePreviewWithinLimits,
  RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES
} from '../../../../../shared/file-preview/raster-image-preview-limits'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import { readCopy, type AreaFile, type StoredCopy } from './file-library'
import { useTranslate } from '@/i18n/use-translate'

const PdfViewer = lazy(() => import('@/components/editor/pdf/PdfViewer'))
const textLimit = 64 * 1024
const pdfLimit = 24 * 1024 * 1024

export function Pending({ label }: { label: string }): React.JSX.Element | null {
  return useDeferredPending(true) ? (
    <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
      <LoadingSpinner className="size-4" />
      {label}
    </p>
  ) : null
}

export function useCopy(areaId: string, id: string): StoredCopy | null | undefined {
  const [copy, setCopy] = useState<StoredCopy | null>()
  useEffect(() => {
    let mounted = true
    void readCopy(areaId, id).then(
      (result) => {
        if (mounted) {
          setCopy(result)
        }
      },
      () => {
        if (mounted) {
          setCopy(null)
        }
      }
    )
    return () => {
      mounted = false
    }
  }, [areaId, id])
  return copy
}

async function previewContent(kind: AreaFile['kind'], blob: Blob): Promise<string> {
  if (kind === 'text') {
    const bytes = await blob.slice(0, textLimit).arrayBuffer()
    return new TextDecoder().decode(bytes, { stream: blob.size > textLimit })
  }
  if (kind === 'binary') {
    const bytes = new Uint8Array(await blob.slice(0, 256).arrayBuffer())
    const rows: string[] = []
    for (let i = 0; i < bytes.length; i += 16) {
      rows.push(
        Array.from(bytes.subarray(i, i + 16), (n) => n.toString(16).padStart(2, '0')).join(' ')
      )
    }
    return rows.join('\n')
  }
  if (kind === 'pdf') {
    if (blob.size > pdfLimit) {
      throw new Error('PDF 미리보기 용량을 초과했습니다.')
    }
    return encodeBase64Bytes(new Uint8Array(await blob.arrayBuffer()))
  }
  if (kind === 'image') {
    const header = await blob.slice(0, RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES).arrayBuffer()
    assertRasterImagePreviewWithinLimits(new Uint8Array(header), blob.type)
  }
  return URL.createObjectURL(blob.slice(0, blob.size, playableBrowserMediaMimeType(blob.type)))
}

export function FilePreview({
  file,
  blob,
  compact
}: {
  file: AreaFile
  blob: Blob
  compact: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [content, setContent] = useState<string>()
  const [failed, setFailed] = useState(false)
  const { kind, title } = file
  useEffect(() => {
    let mounted = true
    let url: string | undefined
    void previewContent(kind, blob).then(
      (result) => {
        if (kind === 'image' || kind === 'video' || kind === 'audio') {
          if (!mounted) {
            URL.revokeObjectURL(result)
          } else {
            url = result
          }
        }
        if (mounted) {
          setContent(result)
        }
      },
      () => {
        if (mounted) {
          setFailed(true)
        }
      }
    )
    return () => {
      mounted = false
      if (url) {
        URL.revokeObjectURL(url)
      }
    }
  }, [blob, kind])

  if (!blob.size) {
    return (
      <p className="text-xs text-muted-foreground">
        {t('aibo.this_file_is_empty_0f723c', 'This file is empty.')}
      </p>
    )
  }
  if (failed) {
    return (
      <p role="alert" className="text-xs text-muted-foreground">
        {kind === 'pdf' && blob.size > pdfLimit
          ? t(
              'aibo.pdf_previews_are_limited_to_941813',
              'PDF previews are limited to {{value0}}.',
              { value0: formatBytes(pdfLimit) }
            )
          : t(
              'aibo.preview_unavailable_for_this_file_25bae5',
              'Preview unavailable for this file.'
            )}{' '}
        {t('aibo.export_a_copy_to_view_9cea67', 'Export a copy to view it.')}
      </p>
    )
  }
  if (content === undefined) {
    return (
      <div>
        <Pending label={t('aibo.preparing_preview_ab5e94', 'Preparing preview…')} />
      </div>
    )
  }
  const media = {
    src: content,
    onError: () => setFailed(true),
    className: cn('mx-auto w-full rounded-md object-contain', compact ? 'max-h-48' : 'max-h-[55vh]')
  }
  if (kind === 'image') {
    return <img {...media} alt={title} draggable={false} />
  }
  if (kind === 'audio') {
    return <audio {...media} aria-label={title} controls preload="metadata" />
  }
  if (kind === 'video') {
    return <video {...media} aria-label={title} controls playsInline preload="metadata" />
  }
  if (kind === 'pdf') {
    return (
      <div className={cn('overflow-hidden rounded-md border', compact ? 'h-64' : 'h-[55vh]')}>
        <Suspense fallback={<Pending label={t('aibo.opening_pdf_9b6ee4', 'Opening PDF…')} />}>
          <PdfViewer content={content} filePath={title} />
        </Suspense>
      </div>
    )
  }
  return (
    <div className="space-y-1">
      {kind === 'binary' ? (
        <p className="text-xs text-muted-foreground">
          {t('aibo.binary_data_first_c0ecdd', 'Binary data · First')} {Math.min(blob.size, 256)}{' '}
          {t('aibo.bytes_0c6e6e', 'bytes')}
        </p>
      ) : (
        blob.size > textLimit && (
          <p className="text-xs text-muted-foreground">
            {t('aibo.showing_the_first_14fac5', 'Showing the first')} {formatBytes(textLimit)}{' '}
            {t('aibo.only_8b12ed', 'only.')}
          </p>
        )
      )}
      <pre
        className={cn(
          'scrollbar-sleek select-text overflow-auto rounded-md bg-muted/50 p-3 font-mono text-xs leading-relaxed',
          compact ? 'max-h-44' : 'max-h-[55vh]',
          kind === 'text' && 'whitespace-pre-wrap wrap-anywhere'
        )}
      >
        {content}
      </pre>
    </div>
  )
}

function AudioPair({ files, blobs }: { files: AreaFile[]; blobs: Blob[] }): React.JSX.Element {
  const t = useTranslate()
  const players = useRef<(HTMLAudioElement | null)[]>([])
  const [active, setActive] = useState(0)
  const [repeat, setRepeat] = useState(false)
  const [error, setError] = useState('')
  const [a, b] = blobs
  const [urls, setUrls] = useState<string[]>([])
  useEffect(() => {
    const sources = [URL.createObjectURL(a), URL.createObjectURL(b)]
    setUrls(sources)
    return () => sources.forEach((url) => URL.revokeObjectURL(url))
  }, [a, b])

  async function switchTrack(): Promise<void> {
    const current = players.current[active]
    const next = players.current[1 - active]
    if (!current || !next) {
      return
    }
    const time = current.currentTime
    if (time >= next.duration) {
      setError('다른 음성의 재생 길이를 넘었습니다. 앞쪽으로 이동한 뒤 전환하세요.')
      return
    }
    try {
      next.currentTime = time
      next.playbackRate = current.playbackRate
      next.volume = current.volume
      next.muted = current.muted
      current.pause()
      await next.play()
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setError('다른 음성을 재생하지 못했습니다.')
      }
    }
  }

  return (
    <div className="space-y-3">
      {files.map((file, i) => (
        <div key={file.id} className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2 text-xs">
            <span
              className={cn(
                'rounded-md px-2 py-1 font-semibold',
                active === i ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
              )}
            >
              {i ? 'B' : 'A'}
            </span>
            <span className="min-w-0 truncate">{file.title}</span>
            <span className="shrink-0 text-muted-foreground">{formatBytes(file.size)}</span>
          </div>
          <audio
            ref={(node) => {
              players.current[i] = node
            }}
            className="w-full"
            src={urls[i]}
            aria-label={`${i ? 'B' : 'A'} · ${file.title}`}
            controls
            loop={repeat}
            preload="metadata"
            onPlay={() => {
              players.current[1 - i]?.pause()
              setError('')
              setActive(i)
            }}
            onError={() =>
              setError(`${i ? 'B' : 'A'} 음성을 재생할 수 없습니다. 파일 형식을 확인하세요.`)
            }
          />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="toolbar"
          variant="outline"
          disabled={!urls.length}
          onClick={() => void switchTrack()}
        >
          <ArrowLeftRight />
          {t('aibo.play_6afb3a', 'Play')} {active ? 'A' : 'B'}{' '}
          {t('aibo.from_the_same_point_df1238', 'from the same point')}
        </Button>
        <Button
          type="button"
          size="toolbar"
          variant={repeat ? 'secondary' : 'ghost'}
          aria-pressed={repeat}
          onClick={() => setRepeat(!repeat)}
        >
          <Repeat />
          {t('aibo.loop_b65a1e', 'Loop')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export function AudioComparison({
  areaId,
  files
}: {
  areaId: string
  files: AreaFile[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const a = useCopy(areaId, files[0].id)
  const b = useCopy(areaId, files[1].id)
  if (a === null || b === null) {
    return (
      <p role="alert" className="text-xs text-destructive">
        {t(
          'aibo.couldnt_find_the_audio_copies_b6e638',
          'Couldn’t find the audio copies to compare.'
        )}
      </p>
    )
  }
  if (!a || !b) {
    return <Pending label={t('aibo.loading_audio_80a1dd', 'Loading audio…')} />
  }
  return <AudioPair files={files} blobs={[a.blob, b.blob]} />
}
