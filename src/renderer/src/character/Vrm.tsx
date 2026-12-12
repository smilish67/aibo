import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName } from '@pixiv/three-vrm'
import { assetURL, matching, type RigProps } from './Character'

export function Vrm({ asset, pose, model, onError, mood, nonce }: RigProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const config = useRef({ model, mood, nonce })
  config.current = { model, mood, nonce }
  useEffect(() => {
    const view = canvas.current!
    const signal = new AbortController()
    let renderer: THREE.WebGLRenderer | undefined,
      avatar: VRM | undefined,
      observer: ResizeObserver | undefined,
      frame = 0
    const load = async () => {
      const response = await fetch(assetURL(asset), { signal: signal.signal })
      if (!response.ok) throw Error()
      const manager = new THREE.LoadingManager()
      manager.setURLModifier((url) => {
        if (!url.startsWith('blob:')) throw Error()
        return url
      })
      const loader = new GLTFLoader(manager)
      loader.register((parser) => new VRMLoaderPlugin(parser))
      const gltf = await loader.parseAsync(await response.arrayBuffer(), '')
      const vrm = gltf.userData.vrm as VRM
      if (!vrm || signal.signal.aborted) {
        VRMUtils.deepDispose(gltf.scene)
        if (!vrm) throw Error()
        return
      }
      avatar = vrm
      VRMUtils.rotateVRM0(vrm)
      const stage = new THREE.Scene()
      stage.add(vrm.scene)
      renderer = new THREE.WebGLRenderer({
        canvas: view,
        alpha: true,
        antialias: true,
        powerPreference: 'low-power'
      })
      renderer.setPixelRatio(Math.min(2, devicePixelRatio))
      const key = new THREE.DirectionalLight(0xfff0e4, 1.8)
      key.position.set(-2, 3, 5)
      stage.add(key, new THREE.HemisphereLight(0xfffff4, 0xf6e3e0, 2.1))
      const joint = (name: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(name)
      const turn = (name: VRMHumanBoneName, x: number, y: number, z: number) =>
        joint(name)?.rotation.set(x, y, z, 'YXZ')
      const center = new THREE.Vector3(),
        size = new THREE.Vector3()
      const camera = new THREE.OrthographicCamera()
      turn('leftUpperArm', 0, 0, 1.26)
      turn('rightUpperArm', 0, 0, -1.26)
      vrm.update(0.016)
      vrm.scene.updateMatrixWorld(true)
      const head = joint('head')?.getWorldPosition(new THREE.Vector3())
      const toe = joint('leftFoot')?.getWorldPosition(new THREE.Vector3())
      const height = head && toe ? Math.abs(head.y - toe.y) * 1.25 : 0
      const box = new THREE.Box3().setFromObject(vrm.scene)
      box.getCenter(center)
      box.getSize(size)
      const h = Number.isFinite(height) && height > 0.2 ? height : Math.max(0.5, size.y * 1.08)
      if (head && toe) center.set(head.x, toe.y + h * 0.47, head.z)
      camera.position.set(center.x, center.y, center.z + h * 2)
      camera.lookAt(center)
      let dirty = true
      const resize = () => {
        if (!renderer) return
        const { width, height } = view.parentElement!.getBoundingClientRect()
        if (!width || !height) return
        renderer.setSize(width, height, false)
        const aspect = width / height
        const size = Math.max(h, (h * 0.56) / aspect) * 0.5
        camera.left = -size * aspect
        camera.right = size * aspect
        camera.top = size
        camera.bottom = -size
        camera.near = 0.001
        camera.far = Math.max(50, h * 5)
        camera.updateProjectionMatrix()
        dirty = true
      }
      observer = new ResizeObserver(resize)
      observer.observe(view.parentElement!)
      resize()
      let last = 0,
        prev = '',
        motionBlend = 0
      const animate = (now: number) => {
        if (signal.signal.aborted || !renderer) return
        frame = requestAnimationFrame(animate)
        const p = pose.current
        const { model, mood, nonce } = config.current
        const expression = matching(model, mood, 'expression')
        const token = [mood, nonce, expression, p.motion].join('.')
        if (!dirty && prev === token && (!p.motion || now - last < 1000 / 32)) return
        dirty = false
        prev = token
        const dt = Math.min((now - last) / 1000, 0.06)
        last = now
        const phase = now * 0.002
        const breath = p.motion ? Math.sin(phase) * 0.018 : 0
        const x = p.motion ? p.gazeX * 0.4 : 0
        const y = p.motion ? p.gazeY * 0.26 : 0
        const wave = p.motion && ['celebrate', 'wave'].includes(mood)
        motionBlend += (Number(wave) - motionBlend) * Math.min(dt * 8, 1)
        const a = motionBlend
        turn('spine', breath, x * 0.17, 0)
        turn('neck', y * 0.25, x * 0.26, 0)
        turn(
          'head',
          y * 0.7 + breath + (mood === 'sleep' ? 0.26 : 0),
          x * 0.66,
          (mood === 'think' ? 0.14 : 0) - x * 0.16
        )
        turn('leftUpperArm', 0, 0, 1.26 + breath)
        turn('leftLowerArm', -0.16, -0.22, 0)
        turn('rightUpperArm', -0.12 * a, -0.35 * a, -1.26 - breath + 1.5 * a)
        turn('rightLowerArm', -0.2 * a, 0.25, -0.06 + 1.25 * a + Math.sin(now * 0.008) * 0.18 * a)
        turn('rightHand', 0, 0.36 * a, Math.sin(now * 0.011) * 0.32 * a)
        const face = vrm.expressionManager
        face?.resetValues()
        face?.setValue('blink', mood === 'sleep' ? 1 : p.blink)
        face?.setValue('aa', mood === 'speak' ? p.volume * 0.85 : 0)
        const name =
          expression ??
          (['happy', 'celebrate', 'wave'].includes(mood)
            ? 'happy'
            : mood === 'sad'
              ? 'sad'
              : mood === 'surprise'
                ? 'surprised'
                : undefined)
        if (name) face?.setValue(name, 0.84)
        vrm.update(dt)
        renderer.render(stage, camera)
      }
      frame = requestAnimationFrame(animate)
    }
    void load().catch(() => {
      if (!signal.signal.aborted) onError('VRM 모델을 열지 못했어요. 다시 시도')
    })
    return () => {
      signal.abort()
      observer?.disconnect()
      cancelAnimationFrame(frame)
      if (avatar) VRMUtils.deepDispose(avatar.scene)
      renderer?.dispose()
      renderer?.forceContextLoss()
    }
  }, [asset.id])
  return <canvas ref={canvas} aria-label={model.name + ' VRM'} />
}
