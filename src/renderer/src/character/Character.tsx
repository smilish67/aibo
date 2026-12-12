import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type RefObject
} from 'react'
import { Heart, LoaderCircle, RotateCcw } from 'lucide-react'
import type { Asset, Mood, Profile } from '../../../shared/domain'
import { buildSpriteAnimationCss } from '../components/pet/sprite-animation-css'
import { detectFramesFromImageData } from '../components/pet/sprite-frame-detection'
import { Nook } from './Nook'
import { Pocket } from './Pocket'
import './character.css'

export type Model = Profile & { asset?: Asset | null }
export type Performance = {
  gazeX: number
  gazeY: number
  volume: number
  blink: number
  mood: Mood
  motion: boolean
  startedAt: number
}
export type RigProps = {
  model: Model
  asset: Asset
  pose: RefObject<Performance>
  mood: Mood
  onError: (message: string) => void
  motion: boolean
  nonce: number
}
const Live = lazy(() => import('./Live').then((m) => ({ default: m.Live })))
const Vrm = lazy(() => import('./Vrm').then((m) => ({ default: m.Vrm })))
export function assetURL(asset: Asset) {
  return 'aibo://app/assets/' + asset.id + '/' + asset.entry
}
export function Badge({
  who,
  size = 38,
  className = ''
}: {
  who: Model
  size?: number
  className?: string
}) {
  const a = who.asset
  return (
    <span
      aria-hidden="true"
      className={'badge-face ' + className}
      style={{
        width: size,
        height: size,
        background: 'color-mix(in srgb, ' + who.outfit.fur + ' 30%, var(--panel))'
      }}
    >
      {a?.kind === 'image' ? (
        <img src={assetURL(a)} alt="" />
      ) : a ? (
        <b style={{ fontSize: size * 0.43 }}>{who.name[0]}</b>
      ) : (
        <Pocket outfit={who.outfit} portrait />
      )}
    </span>
  )
}
const matchAnimation: Record<Mood, string[]> = {
  idle: ['idle'],
  focus: ['review', 'idle'],
  listen: ['waiting', 'idle'],
  happy: ['jumping', 'waving'],
  think: ['review', 'waiting'],
  speak: ['waving', 'idle'],
  celebrate: ['jumping', 'waving'],
  wave: ['waving'],
  sleep: ['sleep', 'idle'],
  surprise: ['jumping'],
  sad: ['failed']
}
export function matching(model: Model, mood: Mood, type: 'motion' | 'expression') {
  const chosen = model.bindings[mood]?.[type]
  const available = (type === 'motion' ? model.asset?.motions : model.asset?.expressions) ?? []
  if (chosen && available.includes(chosen)) return chosen
  const keys = [mood, ...matchAnimation[mood]]
  return keys.map((key) => available.find((x) => x.toLowerCase() === key)).find(Boolean)
}
function Sprite({ asset, mood, model, onError, motion }: RigProps) {
  const name = useId().replace(/[^a-z0-9]/gi, '')
  const node = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [source, setSource] = useState<HTMLImageElement>()
  const sprite = asset.sprite
  const frame = sprite?.frame
  useEffect(() => {
    const obs = new ResizeObserver(([e]) =>
      setSize({ w: e.contentRect.width, h: e.contentRect.height })
    )
    if (node.current) obs.observe(node.current)
    const img = new Image()
    img.onload = () => setSource(img)
    img.onerror = () => onError('스프라이트 이미지를 열 수 없어요.')
    img.src = assetURL(asset)
    return () => {
      img.onload = null
      img.onerror = null
      obs.disconnect()
    }
  }, [asset.id])
  useEffect(() => {
    if (!source || !canvas.current || frame) return
    const view = canvas.current,
      ctx = view.getContext('2d')!
    const img = document.createElement('canvas')
    img.width = source.width
    img.height = source.height
    const off = img.getContext('2d', { willReadFrequently: true })!
    off.drawImage(source, 0, 0)
    const detected = detectFramesFromImageData(
      off.getImageData(0, 0, img.width, img.height)
    )?.frames
    if (!detected?.length || detected.length > 256) {
      onError('투명한 여백으로 나뉜 시트가 필요해요.')
      return
    }
    const w = Math.max(...detected.map((f) => f.w)),
      h = Math.max(...detected.map((f) => f.h))
    view.width = w
    view.height = h
    let i = 0
    const draw = () => {
      const f = detected[i++ % detected.length]
      ctx.clearRect(0, 0, w, h)
      ctx.drawImage(source, f.x, f.y, f.w, f.h, (w - f.w) / 2, h - f.h, f.w, f.h)
    }
    draw()
    if (motion) {
      const timer = setInterval(draw, 1000 / (sprite?.fps ?? 8))
      return () => clearInterval(timer)
    }
  }, [source, frame, motion])
  const selected =
    matching(model, mood, 'motion') ??
    sprite?.defaultAnimation ??
    Object.keys(sprite?.animations ?? {})[0]
  const act = sprite?.animations?.[selected]
  const scale = frame ? Math.min(size.w / frame.width, size.h / frame.height) : 1
  const css =
    frame && source
      ? buildSpriteAnimationCss({
          keyframesId: name + '-' + mood,
          frames: act?.frames ?? Math.max(1, Math.floor(source.width / frame.width)),
          fps: sprite?.fps ?? 8,
          frameWidth: frame.width,
          scale,
          rowOffsetY: -(act?.row ?? 0) * frame.height * scale,
          frameDurationsMs: act?.frameDurationsMs
        })
      : undefined
  return (
    <div ref={node} className="sheet">
      {css && source && frame ? (
        <>
          <style>{css.keyframesCss}</style>
          <div
            style={{
              backgroundImage: 'url(' + assetURL(asset) + ')',
              width: frame.width * scale,
              height: frame.height * scale,
              backgroundSize: source.width * scale + 'px ' + source.height * scale + 'px',
              animation: motion ? css.animationCss : 'none'
            }}
          />
        </>
      ) : (
        <canvas ref={canvas} />
      )}
    </div>
  )
}

type Props = {
  model: Model
  mood: Mood
  motion: boolean
  core: boolean
  voiceLevel?: RefObject<number>
  nonce?: number
  plain?: boolean
  pat?: () => void
  className?: string
}
export function Stage({
  model,
  mood,
  motion,
  core,
  voiceLevel,
  nonce = 0,
  plain,
  pat,
  className = ''
}: Props) {
  const root = useRef<HTMLDivElement>(null)
  const pose = useRef<Performance>({
    gazeX: 0,
    gazeY: 0,
    volume: 0,
    blink: 0,
    mood,
    motion,
    startedAt: 0
  })
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [pats, setPats] = useState(0)
  const held = useRef(0)
  const asset = model.asset
  const missing = asset?.kind === 'live2d' && !core
  useEffect(() => {
    setError('')
  }, [asset?.id, core, retry])
  useEffect(() => {
    Object.assign(pose.current, { mood, motion, startedAt: performance.now() })
  }, [mood, motion, nonce, pats])
  useEffect(() => {
    const host = root.current
    if (!host) return
    let targetX = 0,
      targetY = 0,
      id = 0,
      last = 0,
      nextBlink = performance.now() + 2300
    const reset = () => {
      targetX = targetY = 0
    }
    const track = (e: PointerEvent) => {
      const b = host.getBoundingClientRect()
      if (b.width < 5 || b.height < 5) return
      targetX = Math.tanh((e.clientX - b.x - b.width * 0.5) / (b.width * 0.85))
      targetY = Math.tanh((e.clientY - b.y - b.height * 0.5) / (b.height * 0.7))
    }
    const p = pose.current
    const step = (now: number) => {
      id = requestAnimationFrame(step)
      if (now - last < 32) return
      last = now
      p.gazeX += (targetX - p.gazeX) * 0.25
      p.gazeY += (targetY - p.gazeY) * 0.25
      p.volume = voiceLevel?.current ?? 0
      p.blink = Math.max(0, 1 - Math.abs(now - nextBlink) / 100)
      if (now > nextBlink + 110) nextBlink = now + 2500 + Math.random() * 3900
      if (!asset || missing || error) {
        host.style.setProperty('--eye-x', (p.gazeX * 5).toFixed(1) + 'px')
        host.style.setProperty('--eye-y', (p.gazeY * 4).toFixed(1) + 'px')
        host.style.setProperty('--roll', (p.gazeX * 5).toFixed(2) + 'deg')
        host.style.setProperty('--lid', String(1 - 0.98 * p.blink))
        host.style.setProperty('--mouth', String(p.volume))
      }
    }
    if (motion) {
      window.addEventListener('pointermove', track)
      window.addEventListener('blur', reset)
      id = requestAnimationFrame(step)
    } else {
      p.gazeX = p.gazeY = p.blink = p.volume = 0
      for (const key of ['--eye-x', '--eye-y', '--roll', '--lid', '--mouth'])
        host.style.removeProperty(key)
    }
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('pointermove', track)
      window.removeEventListener('blur', reset)
    }
  }, [motion, asset?.id, missing, error, voiceLevel])
  const props: RigProps = { model, mood, motion, pose, onError: setError, asset: asset!, nonce }
  const style = { '--zoom': model.zoom, '--rise': model.rise + '%' } as CSSProperties
  return (
    <div
      className={[
        'stage',
        plain ? 'stage-clear' : '',
        motion ? 'animate' : 'still',
        className
      ].join(' ')}
      ref={root}
      data-mood={mood}
    >
      {!plain && <Nook scene={model.outfit.scene} />}
      <div
        className={'actor ' + (asset && !missing && !error ? 'custom' : '')}
        style={style}
        key={(asset?.id ?? 'pocket') + retry}
      >
        {!asset || missing || error ? (
          <Pocket outfit={model.outfit} mood={mood} />
        ) : (
          <Suspense fallback={<LoaderCircle className="spin" />}>
            {asset.kind === 'image' ? (
              <img
                className="actor-photo"
                src={assetURL(asset)}
                draggable={false}
                onError={() => setError('이미지를 표시할 수 없어요.')}
                alt=""
              />
            ) : asset.kind === 'sprite' ? (
              <Sprite {...props} />
            ) : asset.kind === 'vrm' ? (
              <Vrm {...props} />
            ) : (
              <Live {...props} />
            )}
          </Suspense>
        )}
      </div>
      {pat && (
        <button
          title={model.name + ' 쓰다듬기'}
          className="touch-character"
          aria-label={model.name + ' 쓰다듬기'}
          onClick={() => {
            if (performance.now() - held.current < 250 && pats) return
            held.current = performance.now()
            setPats((v) => v + 1)
            pat()
          }}
        />
      )}
      {pats > 0 && motion && (
        <span className="pat-fx" key={pats}>
          <Heart size={22} fill="currentColor" />
          <Heart size={13} fill="currentColor" />
        </span>
      )}
      {(missing || error) && (
        <button className="rig-status" onClick={() => setRetry((r) => r + 1)}>
          <RotateCcw size={13} />
          {missing ? 'Live2D 실행 파일을 연결해 주세요.' : error}
        </button>
      )}
    </div>
  )
}
