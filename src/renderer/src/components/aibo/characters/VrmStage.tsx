import { useEffect, useLayoutEffect, useRef } from 'react'
import {
  DirectionalLight,
  HemisphereLight,
  LoadingManager,
  Scene,
  TextureLoader,
  WebGLRenderer,
  MathUtils
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm'
import { fields, list } from './VrmData'
import { maxVrmBytes, validateVrm } from './vrm-model'
import { poseAvatar, type Reaction } from './VrmMotion'
import { motionPlayer, type MotionInput } from './motion-playback'

type Props = Reaction &
  MotionInput & {
    blob: Blob
    name: string
    onReady: () => void
    onError: () => void
  }

function localLoader(signal: AbortSignal) {
  const manager = new LoadingManager()
  const urls = new Set<string>()
  let failed = false
  manager.onError = () => {
    failed = true
  }
  manager.setURLModifier((url) => {
    if (!url.startsWith('blob:')) {
      throw new Error('Nonlocal VRM resource')
    }
    if (signal.aborted) {
      URL.revokeObjectURL(url)
      signal.throwIfAborted()
    }
    urls.add(url)
    return url
  })
  function clear() {
    for (const url of urls) {
      URL.revokeObjectURL(url)
    }
    urls.clear()
  }
  signal.addEventListener(
    'abort',
    () => {
      manager.abort()
      clear()
    },
    { once: true }
  )
  const loader = new GLTFLoader(manager)
  loader.register((parser) => {
    // Preview only the skin and expression rig. Skip secondary physics and constraint graphs.
    const json = fields(parser.json)
    const extensions = fields(json.extensions)
    delete extensions.VRMC_springBone
    if (extensions.VRM) {
      delete fields(extensions.VRM).secondaryAnimation
    }
    for (const entry of list(json.nodes, 2048)) {
      const node = fields(entry)
      if (node.extensions) {
        delete fields(node.extensions).VRMC_node_constraint
      }
    }
    parser.textureLoader = new TextureLoader(manager)
    return new VRMLoaderPlugin(parser)
  })
  return async (data: ArrayBuffer): Promise<VRM> => {
    try {
      const gltf = await loader.parseAsync(data, '')
      const model: unknown = gltf.userData.vrm
      if (failed || signal.aborted || !(model instanceof VRM)) {
        VRMUtils.deepDispose(gltf.scene)
        throw new Error('VRM load failed')
      }
      return model
    } finally {
      clear()
    }
  }
}

function mount(host: HTMLDivElement, blob: Blob, current: () => Props) {
  const controller = new AbortController()
  const { signal } = controller
  let observer: ResizeObserver | undefined
  let renderer: WebGLRenderer | undefined
  let avatar: VRM | undefined
  let frame = 0
  function stop() {
    if (signal.aborted) {
      return
    }
    controller.abort()
    delete host.dataset.aiboMotion
    cancelAnimationFrame(frame)
    observer?.disconnect()
    if (avatar) {
      VRMUtils.deepDispose(avatar.scene)
    }
    if (renderer) {
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    }
  }
  function fail() {
    if (signal.aborted) {
      return
    }
    stop()
    current().onError()
  }
  async function start() {
    if (blob.size < 32 || blob.size > maxVrmBytes) {
      throw new Error('Invalid VRM size')
    }
    const data = await blob.arrayBuffer()
    signal.throwIfAborted()
    validateVrm(data)
    const vrm = await localLoader(signal)(data)
    if (signal.aborted) {
      VRMUtils.deepDispose(vrm.scene)
      return
    }
    avatar = vrm
    VRMUtils.rotateVRM0(vrm)
    const pose = poseAvatar(vrm)
    const play = motionPlayer(current())
    const scene = new Scene()
    const key = new DirectionalLight(0xfff1de, 1.75)
    key.position.set(3, 4, 5)
    const rim = new DirectionalLight(0xd8e6ff, 0.75)
    rim.position.set(-3, 1, -2)
    scene.add(vrm.scene, key, rim, new HemisphereLight(0xfff9f0, 0xfce5e8, 2.1))
    const view = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
    renderer = view
    view.setClearColor(0, 0)
    const canvas = view.domElement
    canvas.className = 'block size-full'
    canvas.addEventListener('webglcontextlost', fail, { signal })
    host.append(canvas)
    const pointer = { x: 0, y: 0 }
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    window.addEventListener(
      'pointermove',
      (event) => {
        if (motion.matches) {
          return
        }
        const rect = canvas.getBoundingClientRect()
        if (!rect.width || !rect.height) {
          return
        }
        pointer.x = MathUtils.clamp(
          (event.clientX - rect.left - rect.width * 0.5) / (rect.width * 0.85),
          -1,
          1
        )
        pointer.y = MathUtils.clamp(
          (event.clientY - rect.top - rect.height * 0.39) / (rect.height * 0.65),
          -1,
          1
        )
      },
      { passive: true, signal }
    )
    window.addEventListener(
      'pointerout',
      (event) => {
        if (!event.relatedTarget) {
          pointer.x = 0
          pointer.y = 0
        }
      },
      { signal }
    )
    let ready = false
    let dirty = true
    let visible = false
    let last = -100
    let previous: Reaction | undefined
    function resize() {
      if (signal.aborted) {
        return
      }
      try {
        const { clientWidth: w, clientHeight: h } = host
        visible = w > 0 && h > 0
        if (!visible) {
          return
        }
        const scale = Math.min(2, window.devicePixelRatio || 1, 2048 / Math.max(w, h))
        view.setSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), false)
        pose.fit(w / h)
        dirty = true
      } catch {
        fail()
      }
    }
    function draw(now: number) {
      if (signal.aborted) {
        return
      }
      frame = requestAnimationFrame(draw)
      if (!visible || document.hidden || now - last < 1000 / 32) {
        return
      }
      const input = current()
      const { mood, intensity } = input
      const step = play(now, input, motion.matches)
      if (!dirty && motion.matches && previous?.mood === mood && previous.intensity === intensity) {
        return
      }
      const dt = Math.min((now - last) / 1000, 0.07)
      last = now
      previous = { mood, intensity }
      dirty = false
      try {
        pose.update(dt, previous, pointer, motion.matches, step)
        view.render(scene, pose.camera)
        const active = step && (input.previewMotion ? 'preview' : 'request')
        if (host.dataset.aiboMotion !== active) {
          if (active) {
            host.dataset.aiboMotion = active
          } else {
            delete host.dataset.aiboMotion
          }
        }
      } catch {
        fail()
        return
      }
      if (!ready) {
        ready = true
        current().onReady()
      }
    }
    motion.addEventListener(
      'change',
      () => {
        dirty = true
      },
      { signal }
    )
    observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()
    if (!signal.aborted) {
      frame = requestAnimationFrame(draw)
    }
  }
  void start().catch(fail)
  return stop
}

export default function VrmStage(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  }, [props])
  useEffect(() => {
    if (!host.current) {
      return
    }
    return mount(host.current, props.blob, () => latest.current)
  }, [props.blob])
  return (
    <div
      ref={host}
      role="img"
      aria-label={props.name}
      className="size-full min-w-0 min-h-0 overflow-hidden"
    />
  )
}
