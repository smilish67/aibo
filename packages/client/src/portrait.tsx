import React, { useEffect, useRef, useState } from 'react'
import { install as installStaticShaders } from '@pixi/unsafe-eval'
import type { CharacterManifest } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { workspacePath } from './transport.ts'
import { AnimationClock } from './animation-clock.ts'
import { createPortraitMotion, type PortraitInput, type Rig } from './portrait-motion.ts'

type Model = Rig & {
  internalModel: {
    width: number
    height: number
    on: (event: string, f: () => void) => void
    off: (event: string, f: () => void) => void
  }
  anchor: { set: (x: number, y: number) => void }
  position: { set: (x: number, y: number) => void }
  scale: { set: (n: number) => void }
  update: (ms: number) => void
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
      const path = workspacePath(workspace) + '/characters/runtime/assets/' + src
      script.src = new URL(path, location.href).href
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

export interface PortraitProps extends PortraitInput {
  workspaceId: string
  character?: Character | null
  className?: string
  /** `stage` fills a tall screen as in a video call, with a little room above the head. */
  crop?: 'full' | 'bust' | 'stage'
  /** Out of sight. She holds still and costs nothing. */
  paused?: boolean
  /** The most pictures a second, for a phone that lies on the table. */
  rate?: number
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
  const [round, retry] = useState(0)
  const m = props.character?.manifest
  // What was missing may be there by now: somebody put the files in and came back.
  useEffect(() => {
    if (!error) return
    const again = () => retry((n) => n + 1)
    const events = ['focus', 'aibo-runtime']
    for (const event of events) window.addEventListener(event, again)
    return () => events.forEach((event) => window.removeEventListener(event, again))
  }, [error])
  useEffect(() => {
    // The mounted renderer keeps its WebGL shader state per window. The studio
    // preview and the assistant must never bind resources from each other's GL
    // contexts. Keep the primary stage direct and give the preview a blank realm.
    // Outside the window of the app, she draws in the clock of the window she stands in.
    const host = props.studioPreview
      ? preview.current?.contentWindow
      : canvas.current?.ownerDocument.defaultView
    setError(false)
    setReady(false)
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
    const fail = () => {
      if (cancelled) return
      setError(true)
      dispose()
      dispose = () => {}
    }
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
      dispose = () => model.destroy(destroy)
      const app = new PIXI.Application({
        view: element,
        width: 2,
        height: 2,
        resolution: Math.min(host.devicePixelRatio || 1, 1.75),
        autoStart: false,
        backgroundAlpha: 0,
        // Live2D draws textured meshes with alpha edges. Keep the high-DPI
        // backing surface, without multisampling every overlapping layer.
        antialias: false,
        powerPreference: 'high-performance'
      })
      app.stage.addChild(model)
      dispose = () => app.destroy(false, destroy)
      const inner = model.internalModel
      const motion = createPortraitMotion(model)
      model.anchor.set(0.5, 0)
      let crop = latest.current.crop
      // A canvas loses its picture together with its size. So it only changes right before she
      // is drawn anew, and nobody ever sees her gone for a moment.
      let fits = false
      const fit = () => {
        fits = true
        crop = latest.current.crop
        const rect = element.getBoundingClientRect()
        const w = Math.max(1, Math.floor(rect.width)),
          h = Math.max(1, Math.floor(rect.height))
        app.renderer.resize(w, h)
        if (crop === 'stage') {
          // Nothing below her may show, whatever the screen's shape.
          const scale = h / (inner.height * 1.08)
          model.scale.set(scale)
          return model.position.set(w / 2, h * 0.105)
        }
        const factor = crop === 'bust' ? 0.54 : 0.96
        const scale = Math.min(w / (inner.width * 0.74), h / (inner.height * factor))
        model.scale.set(scale)
        model.position.set(w / 2, Math.max(0, h - inner.height * scale))
      }
      const observer = new (host as Window & typeof globalThis).ResizeObserver(() => {
        fits = false
      })
      let raf = 0,
        elapsed = 0,
        count = 0,
        record = 0,
        started = -1,
        slow = 0,
        last = 0
      // A screen that saves power shows 30 pictures a second however small they are. Then a
      // coarser picture helps nobody.
      let tried: { fps: number; resolution: number } | undefined
      let capped = false
      const cadence = new AnimationClock()
      function visibility() {
        cadence.reset()
        started = -1
        record = 0
        slow = 0
      }
      const reduced = host.matchMedia('(prefers-reduced-motion: reduce)')
      const move = (e: PointerEvent) => {
        const rect = element.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        motion.point({
          x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
          y: ((e.clientY - rect.top) / rect.height) * 2 - 1
        })
      }
      const leave = () => motion.point()
      const pose = () => {
        const input = latest.current
        motion.apply(elapsed, input, input.character?.manifest ?? m, reduced.matches)
      }
      function draw(now: number) {
        if (cancelled) return
        raf = host!.requestAnimationFrame(draw)
        const { rate, paused } = latest.current
        if (host!.document.hidden) return
        if (paused) return visibility()
        if (rate && now - last < 1000 / rate - 4) return
        last = now
        elapsed = cadence.tick(now)
        if (!elapsed) return
        try {
          if (!fits || crop !== latest.current.crop) fit()
          model.update(elapsed)
          app.render()
        } catch {
          fail()
          return
        }
        count++
        if (started < 0) started = now
        else record++
        if (count === 1) {
          setReady(true)
          latest.current.onReady?.()
        }
        if (now - started >= 1000) {
          const fps = (record * 1000) / (now - started)
          slow = !capped && fps < Math.min(60, rate ?? 60) * 0.95 ? slow + 1 : 0
          if (slow >= 2 && tried && fps < tried.fps * 1.1) {
            app.renderer.resolution = tried.resolution
            capped = true
            fits = false
          } else if (slow >= 2 && app.renderer.resolution > 1) {
            tried ??= { fps, resolution: app.renderer.resolution }
            app.renderer.resolution = Math.max(1, app.renderer.resolution - 0.25)
            fits = false
            slow = 0
          }
          latest.current.onStats?.({
            frames: count,
            fps,
            mouth: motion.mouth,
            emotion: motion.emotion
          })
          started = now
          record = 0
        }
      }
      dispose = () => {
        host.cancelAnimationFrame(raf)
        host.document.removeEventListener('visibilitychange', visibility)
        observer.disconnect()
        element.removeEventListener('pointermove', move)
        element.removeEventListener('pointerleave', leave)
        element.removeEventListener('pointercancel', leave)
        inner.off('beforeModelUpdate', pose)
        app.destroy(false, destroy)
      }
      observer.observe(element)
      host.document.addEventListener('visibilitychange', visibility)
      element.addEventListener('pointermove', move)
      element.addEventListener('pointerleave', leave)
      element.addEventListener('pointercancel', leave)
      inner.on('beforeModelUpdate', pose)
      raf = host.requestAnimationFrame(draw)
    }
    void mount().catch(fail)
    return () => {
      cancelled = true
      dispose()
      if (props.studioPreview) element.remove()
    }
  }, [props.workspaceId, m?.handle, m?.live2d.modelJsonPath, props.studioPreview, round])
  return (
    <div
      className={props.className}
      style={{ position: 'relative', minWidth: 0, minHeight: 0, overflow: 'hidden' }}
      data-stage={error ? 'failed' : m && ready ? 'ready' : 'idle'}
    >
      {m && props.studioPreview && (
        <iframe
          ref={preview}
          title={tr('Preview of {displayName}', { displayName: m.displayName })}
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
            color: 'var(--soft, #c3c3ca)',
            textAlign: 'center',
            padding: 16
          }}
          role="status"
        >
          {!m
            ? tr('Choose a companion in the character studio')
            : error
              ? props.studioPreview
                ? tr("Couldn't show this character.")
                : tr("Couldn't show the character. Have a look in the character studio.")
              : tr('Loading {displayName}', { displayName: m.displayName })}
        </span>
      )}
    </div>
  )
}
