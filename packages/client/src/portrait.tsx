import React, { useEffect, useRef, useState } from 'react'
import { install as installStaticShaders } from '@pixi/unsafe-eval'
import type { CharacterManifest, VoiceFrame } from '@aibo/protocol'
import { workspacePath } from './transport.ts'
import { AnimationClock } from './animation-clock.ts'

type Core = {
  getParameterIndex: (name: string) => number
  setParameterValueByIndex: (index: number, value: number) => void
  _model?: { parameters: { ids: string[] } }
}
type Model = {
  internalModel: {
    width: number
    height: number
    coreModel: Core
    on: (event: string, f: () => void) => void
    off: (event: string, f: () => void) => void
  }
  anchor: { set: (x: number, y: number) => void }
  position: { set: (x: number, y: number) => void }
  scale: { set: (n: number) => void }
  update: (ms: number) => void
  motion: (group: string) => Promise<boolean>
  expression: (name: string) => Promise<boolean>
  destroy: (options: unknown) => void
}
interface Runtime {
  Application: new (options: unknown) => {
    renderer: { resolution: number; resize: (w: number, h: number) => void }
    stage: { addChild: (model: Model) => void }
    render: () => void
    destroy: (remove: boolean, options: unknown) => void
  }
  live2d: { Live2DModel: { from: (url: string, options: unknown) => Promise<Model> } }
}
type WindowRuntime = Window & { PIXI?: Runtime; Live2DCubismCore?: unknown }
export type Character = { id: string; manifest: CharacterManifest; active: boolean }
const runtimes = new WeakMap<Window, Promise<Runtime>>()
async function loadRuntime(workspace: string, host: WindowRuntime) {
  const load = (src: string) =>
    new Promise<void>((ok, fail) => {
      const script = host.document.createElement('script')
      script.src = workspacePath(workspace) + '/characters/runtime/assets/' + src
      script.onload = () => ok()
      script.onerror = () => {
        script.remove()
        fail(Error('missing runtime'))
      }
      host.document.head.append(script)
    })
  if (!host.PIXI) await load('pixi.min.js')
  if (!host.PIXI) throw Error('incomplete runtime')
  // Pixi 6's CSP adapter supplies static uniform setters so the host can forbid eval.
  installStaticShaders(host.PIXI as unknown as Parameters<typeof installStaticShaders>[0])
  if (!host.Live2DCubismCore) await load('live2dcubismcore.min.js')
  if (!host.PIXI?.live2d) await load('pixi-live2d-display-cubism4.min.js')
  if (!host.PIXI?.live2d) throw Error('incomplete runtime')
  return host.PIXI
}

export interface PortraitProps {
  workspaceId: string
  character?: Character | null
  frame?: VoiceFrame | null
  emotion?: VoiceFrame['emotion']
  className?: string
  crop?: 'full' | 'bust'
  studioPreview?: boolean
  onReady?: () => void
  onStats?: (metrics: { frames: number; fps: number; mouth: number; emotion: string }) => void
}
export function Portrait(props: PortraitProps) {
  const latest = useRef(props)
  latest.current = props
  const canvas = useRef<HTMLCanvasElement>(null)
  const preview = useRef<HTMLIFrameElement>(null)
  const [error, setError] = useState(false)
  const [ready, setReady] = useState(false)
  const m = props.character?.manifest
  useEffect(() => {
    // The mounted renderer keeps its WebGL shader state per window. The studio
    // preview and the assistant must never bind resources from each other's GL
    // contexts. Keep the primary stage direct and give the preview a blank realm.
    const host = props.studioPreview ? preview.current?.contentWindow : window
    if (!host || !m) return
    const element = props.studioPreview ? host.document.createElement('canvas') : canvas.current
    if (!element) return
    if (props.studioPreview) {
      host.document.body.style.margin = '0'
      Object.assign(element.style, { display: 'block', width: '100vw', height: '100vh' })
      host.document.body.replaceChildren(element)
    }
    const root =
      workspacePath(props.workspaceId) + '/characters/' + encodeURIComponent(m.handle) + '/assets/'
    const prefix = '/data/characters/' + m.handle + '/'
    const modelUrl =
      root + m.live2d.modelJsonPath.slice(prefix.length).split('/').map(encodeURIComponent).join('/')
    let cancelled = false
    let dispose = () => {}
    setError(false)
    setReady(false)
    const mount = async () => {
      const loading =
        runtimes.get(host) ??
        loadRuntime(props.workspaceId, host).catch((e) => {
          runtimes.delete(host)
          throw e
        })
      runtimes.set(host, loading)
      const PIXI = await loading
      if (cancelled) return
      const model = await PIXI.live2d.Live2DModel.from(new URL(modelUrl, location.href).href, {
        autoUpdate: false,
        autoInteract: false,
        motionPreload: 'NONE'
      })
      const destroy = { children: true, texture: false, baseTexture: false }
      if (cancelled) {
        model.destroy(destroy)
        return
      }
      const app = new PIXI.Application({
        view: element,
        width: 2,
        height: 2,
        resolution: Math.min(devicePixelRatio || 1, 1.75),
        autoStart: false,
        backgroundAlpha: 0,
        // Live2D draws textured meshes with alpha edges. Keep the high-DPI
        // backing surface, without multisampling every overlapping layer.
        antialias: false,
        powerPreference: 'high-performance'
      })
      app.stage.addChild(model)
      const inner = model.internalModel
      const core = inner.coreModel
      const indexes = new Map(core._model?.parameters.ids.map((name, i) => [name, i]))
      const put = (name: string, value: number) => {
        const index = indexes.get(name)
        if (index !== undefined) core.setParameterValueByIndex(index, value)
      }
      model.anchor.set(0.5, 0)
      const fit = () => {
        const rect = element.getBoundingClientRect()
        const w = Math.max(1, Math.floor(rect.width)),
          h = Math.max(1, Math.floor(rect.height))
        app.renderer.resize(w, h)
        const factor = props.crop === 'bust' ? 0.54 : 0.96
        const scale = Math.min(w / (inner.width * 0.74), h / (inner.height * factor))
        model.scale.set(scale)
        model.position.set(w / 2, Math.max(0, h - inner.height * scale))
      }
      const observer = new ResizeObserver(fit)
      observer.observe(element)
      fit()
      let raf = 0,
        clock = 0,
        mouth = 0,
        look = 0,
        aim = 0,
        emotion = '',
        count = 0,
        record = 0,
        started = -1,
        slow = 0
      const cadence = new AnimationClock()
      function visibility() {
        cadence.reset()
        started = -1
        record = 0
        slow = 0
      }
      document.addEventListener('visibilitychange', visibility)
      let gestureStart = 0
      const reduced = matchMedia('(prefers-reduced-motion: reduce)')
      const move = (e: PointerEvent) => {
        const rect = element.getBoundingClientRect()
        aim = Math.min(1, Math.max(-1, ((e.clientX - rect.left) / rect.width) * 2 - 1))
      }
      const leave = () => {
        aim = 0
      }
      element.addEventListener('pointermove', move)
      element.addEventListener('pointerleave', leave)
      const pose = () => {
        const manifest = latest.current.character?.manifest ?? m
        const current = latest.current.frame?.emotion ?? latest.current.emotion ?? 'neutral'
        const mapping = manifest.emotionMap[current] ?? manifest.emotionMap.neutral
        const expression = mapping.expression
        if (emotion !== current) {
          emotion = current
          gestureStart = clock
          if (!indexes.has(expression) && expression !== 'neutral')
            void model.expression(expression).catch(() => {})
          void model.motion(mapping.motion).catch(() => {})
        }
        for (const state of Object.values(manifest.emotionMap))
          if (state && indexes.has(state.expression))
            put(state.expression, state.expression === expression ? 0.76 : 0)
        const interval = clock % 4.6
        const open = 1 - Math.max(0, 1 - Math.abs(interval - 3.8) / 0.11)
        const t = clock - gestureStart
        const gesture = Math.sin(t * 8) * Math.exp(-t * 2)
        const strength = reduced.matches ? 0 : 1
        const x =
          look * 12 +
          strength * (Math.sin(clock * 0.7) * 2.4 + (mapping.motion === 'Shake' ? gesture * 14 : 0))
        const y =
          strength *
          (Math.sin(clock * 1.3) * 1.8 + (['Nod', 'Bow'].includes(mapping.motion) ? -gesture * 19 : 0))
        put('ParamAngleX', x)
        put('ParamAngleY', y)
        put('ParamAngleZ', Math.sin(clock * 0.53) * 2.6 * strength)
        put('ParamBreath', 0.5 + 0.35 * Math.sin(clock * 1.83) * strength)
        put('ParamEyeBallX', look * 0.55)
        put('ParamEyeLOpen', open)
        put('ParamEyeROpen', open)
        put('ParamMouthForm', emotion === 'happy' ? 0.88 : emotion === 'apologetic' ? -0.3 : 0.06)
        put(manifest.live2d.lipSyncParam, mouth)
      }
      inner.on('beforeModelUpdate', pose)
      function draw(now: number) {
        if (cancelled) return
        raf = requestAnimationFrame(draw)
        if (document.hidden) return
        const dt = cadence.tick(now)
        if (!dt) return
        clock += dt / 1000
        look += (aim - look) * (1 - Math.exp(-dt / 110))
        mouth += (Math.min(1, (latest.current.frame?.rms ?? 0) * 2.5) - mouth) * (1 - Math.exp(-dt / 40))
        model.update(dt)
        app.render()
        count++
        if (started < 0) started = now
        else record++
        if (count === 1) {
          setReady(true)
          latest.current.onReady?.()
        }
        if (now - started >= 1000) {
          const fps = (record * 1000) / (now - started)
          slow = fps < 57 ? slow + 1 : 0
          if (slow >= 2 && app.renderer.resolution > 1) {
            app.renderer.resolution = Math.max(1, app.renderer.resolution - 0.25)
            fit()
            slow = 0
          }
          latest.current.onStats?.({
            frames: count,
            fps,
            mouth,
            emotion
          })
          started = now
          record = 0
        }
      }
      dispose = () => {
        cancelAnimationFrame(raf)
        document.removeEventListener('visibilitychange', visibility)
        observer.disconnect()
        element.removeEventListener('pointermove', move)
        element.removeEventListener('pointerleave', leave)
        inner.off('beforeModelUpdate', pose)
        app.destroy(false, destroy)
      }
      raf = requestAnimationFrame(draw)
    }
    void mount().catch(() => {
      if (!cancelled) setError(true)
    })
    return () => {
      cancelled = true
      dispose()
      if (props.studioPreview) element.remove()
    }
  }, [props.workspaceId, m?.handle, m?.live2d.modelJsonPath, props.crop, props.studioPreview])
  return (
    <div
      className={props.className}
      style={{ position: 'relative', minWidth: 0, minHeight: 0, overflow: 'hidden' }}
      data-stage={error ? 'failed' : m && ready ? 'ready' : 'idle'}
    >
      {m && props.studioPreview && (
        <iframe
          ref={preview}
          title={m.displayName + ' 미리보기'}
          tabIndex={-1}
          style={{ display: 'block', width: '100%', height: '100%', border: 0, pointerEvents: 'none' }}
        />
      )}
      {m && !props.studioPreview && (
        <canvas
          ref={canvas}
          aria-label={m.displayName}
          style={{ display: 'block', width: '100%', height: '100%' }}
        />
      )}
      {(!m || !ready || error) && (
        <span
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            fontSize: 13,
            color: '#a7b0c4',
            textAlign: 'center',
            padding: 16
          }}
          role="status"
        >
          {!m
            ? '캐릭터 제작소에서 동료를 선택하세요'
            : error
              ? '모델과 Live2D 런타임을 확인하세요'
              : m.displayName + ' 불러오는 중'}
        </span>
      )}
    </div>
  )
}
