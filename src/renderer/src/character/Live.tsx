import { useEffect, useRef } from 'react'
import * as PIXI from 'pixi.js'
import { install } from '@pixi/unsafe-eval'
import { assetURL, matching, type RigProps } from './Character'

// The adapter and Core are supplied by the owner. The host serves only the pinned pair.
type Core = {
  getParameterCount(): number
  getParameterIndex(id: string): number
  setParameterValueById(key: string, value: number, weight?: number): void
  addParameterValueById(key: string, value: number, weight?: number): void
}
interface LiveObject extends PIXI.Container {
  anchor: PIXI.ObservablePoint
  update(ms: number): void
  motion(group: string, index?: number, priority?: number): Promise<boolean>
  expression(name: string): Promise<boolean>
  internalModel: {
    coreModel: Core
    on(event: string, f: () => void): void
    motionManager: { expressionManager?: { resetExpression(): void } }
  }
}
type Adapter = {
  live2d: { Live2DModel: { from(url: string, options: object): Promise<LiveObject> } }
}
let runtime: Promise<Adapter> | undefined
function script(name: string) {
  return new Promise<void>((resolve, reject) => {
    const node = document.createElement('script')
    node.onload = () => resolve()
    node.onerror = () => reject(Error('Live2D 실행 파일을 등록해 주세요.'))
    node.src = 'aibo://app/runtime/' + name + '.js'
    document.head.append(node)
  })
}
async function load(): Promise<Adapter> {
  if (runtime) return runtime
  runtime = (async () => {
    install({ ShaderSystem: PIXI.ShaderSystem })
    const global = window as unknown as { PIXI: Adapter }
    global.PIXI = { ...PIXI } as unknown as Adapter
    await script('core')
    await script('adapter')
    if (!global.PIXI.live2d?.Live2DModel) throw Error('Cubism 4 어댑터를 읽지 못했어요.')
    return global.PIXI
  })()
  runtime.catch(() => {
    runtime = undefined
  })
  return runtime
}
export function Live({ model, asset, pose, onError, mood, motion, nonce }: RigProps) {
  const el = useRef<HTMLCanvasElement>(null)
  const values = useRef({ model, mood, motion, nonce })
  values.current = { model, mood, motion, nonce }
  useEffect(() => {
    const view = el.current!
    let disposed = false,
      frame = 0,
      observer: ResizeObserver | undefined,
      app: PIXI.Application | undefined,
      rig: LiveObject | undefined
    const run = async () => {
      const renderer = await load()
      if (disposed) return
      app = new PIXI.Application({
        view,
        resolution: Math.min(devicePixelRatio, 2),
        autoDensity: false,
        backgroundAlpha: 0,
        autoStart: false,
        antialias: true,
        sharedTicker: false,
        width: 320,
        height: 360
      })
      app.stop()
      const instance = await renderer.live2d.Live2DModel.from(assetURL(asset), {
        autoUpdate: false,
        autoInteract: false,
        motionPreload: 'NONE'
      })
      if (disposed) {
        instance.destroy()
        return
      }
      rig = instance
      app.stage.addChild(instance)
      const { width, height } = instance
      const core = instance.internalModel.coreModel
      // The Cubism 4 adapter assigns virtual indices after the physical ones for missing IDs.
      const count = core.getParameterCount()
      const aliases = (id: string) =>
        [
          id,
          id
            .replace(/([a-z])([A-Z])/g, '$1_$2')
            .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
            .toUpperCase()
        ].find((s) => {
          const index = core.getParameterIndex(s)
          return Number.isInteger(index) && index >= 0 && index < count
        })
      const map = new Map(
        [
          'ParamAngleX',
          'ParamAngleY',
          'ParamAngleZ',
          'ParamBodyAngleX',
          'ParamEyeBallX',
          'ParamEyeBallY',
          'ParamMouthOpenY',
          'ParamEyeLOpen',
          'ParamEyeROpen',
          'ParamMouthForm'
        ].map((s) => [s, aliases(s)])
      )
      instance.internalModel.on('beforeModelUpdate', () => {
        const p = pose.current
        if (!p.motion) return
        const add = (name: string, x: number) => {
          const k = map.get(name)
          if (k) core.addParameterValueById(k, x)
        }
        const put = (name: string, x: number) => {
          const k = map.get(name)
          if (k) core.setParameterValueById(k, x)
        }
        if (p.mood === 'speak') put('ParamMouthOpenY', p.volume * 0.88)
        if (p.mood === 'happy' || p.mood === 'celebrate') put('ParamMouthForm', 0.85)
        if (p.mood === 'sleep' || p.blink > 0.08) {
          put('ParamEyeLOpen', p.mood === 'sleep' ? 0 : 1 - p.blink)
          put('ParamEyeROpen', p.mood === 'sleep' ? 0 : 1 - p.blink)
        }
        const phase = performance.now() * 0.0016
        add('ParamEyeBallX', p.gazeX * 0.6)
        add('ParamEyeBallY', -p.gazeY * 0.42)
        add('ParamAngleX', p.gazeX * 14 + 1.6 * Math.sin(phase))
        add('ParamAngleY', -p.gazeY * 9 + Math.cos(phase))
        add('ParamAngleZ', (p.mood === 'think' ? 7 : 0) + p.gazeX * -3.5)
        add('ParamBodyAngleX', 2.8 * p.gazeX)
      })
      const resize = () => {
        if (!app || disposed) return
        const b = view.parentElement!.getBoundingClientRect()
        app.renderer.resize(Math.max(1, b.width), Math.max(1, b.height))
        instance.anchor.set(0.5, 0.5)
        instance.scale.set(Math.min(b.width / width, b.height / height))
        instance.position.set(b.width / 2, b.height - instance.height / 2)
        app.render()
      }
      observer = new ResizeObserver(resize)
      observer.observe(view.parentElement!)
      resize()
      let last = 0,
        previous = ''
      const tick = (now: number) => {
        if (!app || disposed) return
        const v = values.current
        const action = matching(v.model, v.mood, 'motion'),
          expression = matching(v.model, v.mood, 'expression')
        const token = [v.mood, v.nonce, v.motion, action, expression].join('/')
        const changed = token !== previous
        frame = requestAnimationFrame(tick)
        if (!changed && (!v.motion || now - last < 1000 / 32)) return
        if (changed) {
          previous = token
          if (action && v.motion) void instance.motion(action, undefined, 3).catch(() => {})
          if (expression) void instance.expression(expression).catch(() => {})
          else instance.internalModel.motionManager.expressionManager?.resetExpression()
        }
        instance.update(Math.min(now - last, 64))
        last = now
        app.render()
      }
      frame = requestAnimationFrame(tick)
    }
    void run().catch(() => {
      if (!disposed) onError('Live2D 모델을 열지 못했어요. 다시 시도')
    })
    return () => {
      disposed = true
      observer?.disconnect()
      cancelAnimationFrame(frame)
      if (rig) {
        app?.stage.removeChild(rig)
        rig.destroy({ children: true, texture: true, baseTexture: true })
      }
      app?.destroy(false)
    }
  }, [asset.id])
  return <canvas ref={el} aria-label={model.name + ' Live2D'} />
}
