import { Box3, MathUtils, OrthographicCamera, Vector3 } from 'three'
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm'
import type { MotionStep } from './motion'

export type Reaction = {
  mood: 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy'
  intensity: number
}

export function poseAvatar(vrm: VRM) {
  const bone = (name: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(name)
  const rotate = (name: VRMHumanBoneName, x: number, y: number, z: number) => {
    bone(name)?.rotation.set(x, y, z, 'YXZ')
  }
  const legacy = vrm.meta.metaVersion === '0' ? -1 : 1
  const arm = (name: VRMHumanBoneName) => ((bone(name)?.position.x ?? 0) > 0 ? -1 : 1)
  const left = arm('leftLowerArm')
  const right = arm('rightLowerArm')
  const face = vrm.expressionManager
  const bothEyes = !!face?.getExpression('blink')
  let x = 0,
    y = 0,
    tilt = 0,
    nod = 0,
    smile = 0,
    surprise = 0,
    mouth = 0
  let elapsed = 0
  let nextBlink = 1.8 + Math.random() * 1.2
  function update(
    dt: number,
    reaction: Reaction,
    pointer: { x: number; y: number },
    reduce: boolean,
    pose?: Omit<MotionStep, 'ms'>
  ) {
    const { mood, intensity } = reaction
    const speaking = mood === 'speaking'
    const listening = mood === 'listening'
    const thinking = mood === 'thinking'
    const happy = mood === 'happy'
    if (!reduce) {
      elapsed += dt
    }
    const breathe = reduce ? 0 : Math.sin(elapsed * 1.85) * 0.012
    const shift = reduce ? 0 : Math.sin(elapsed * 0.91) * 0.025
    const blend = reduce ? 1 : 1 - Math.exp(-dt * 7)
    const voice = speaking && Number.isFinite(intensity) ? MathUtils.clamp(intensity, 0, 1) : 0
    x += ((reduce ? 0 : pointer.x) - x) * blend
    y += ((reduce ? 0 : pointer.y) - y) * blend
    tilt += ((reduce ? 0 : thinking ? 0.13 : listening ? -0.075 : happy ? 0.055 : 0) - tilt) * blend
    nod +=
      ((reduce ? 0 : listening ? 0.065 : thinking ? -0.09 : speaking ? voice * 0.055 : 0) - nod) *
      blend
    smile += ((happy ? 0.78 : speaking ? 0.12 : listening ? 0.16 : 0.045) - smile) * blend
    surprise += ((listening ? 0.19 : 0) - surprise) * blend
    mouth += (voice - mouth) * (reduce ? 1 : 1 - Math.exp(-dt * 21))
    if (elapsed > nextBlink + 0.18) {
      nextBlink = elapsed + 2.6 + Math.random() * 3
    }
    const blink = reduce ? 0 : Math.max(0, 1 - Math.abs(elapsed - nextBlink - 0.075) / 0.075)
    const pitch = MathUtils.degToRad(pose?.nod ?? 0) * legacy
    const roll = MathUtils.degToRad(pose?.tilt ?? 0) * legacy
    const yaw = MathUtils.degToRad(pose?.turn ?? 0)
    const neckShare = bone('neck') ? 0.3 : 0
    const headShare = 1 - neckShare
    rotate('spine', legacy * (breathe + nod * 0.18), x * 0.045, 0)
    rotate(
      'neck',
      legacy * y * 0.05 + pitch * neckShare,
      x * 0.08 + yaw * neckShare,
      tilt * 0.2 + roll * neckShare
    )
    rotate(
      'head',
      legacy * (y * 0.14 + breathe + nod) + pitch * headShare,
      x * 0.22 + shift + yaw * headShare,
      tilt * 0.8 - x * 0.032 * legacy + roll * headShare
    )
    rotate('leftUpperArm', 0, 0, left * (1.34 + breathe))
    rotate('rightUpperArm', 0, 0, right * (1.34 + breathe))
    rotate('leftLowerArm', -0.1, -left * 0.15, 0)
    rotate('rightLowerArm', -0.1, -right * 0.15, 0)
    if (vrm.lookAt) {
      vrm.lookAt.yaw = x * 10
      vrm.lookAt.pitch = y * 8
    }
    if (bothEyes) {
      face?.setValue('blink', blink)
    } else {
      face?.setValue('blinkLeft', blink)
      face?.setValue('blinkRight', blink)
    }
    face?.setValue('happy', smile + (1 - smile) * ((pose?.smile ?? 0) / 100))
    face?.setValue('surprised', surprise)
    face?.setValue('aa', mouth * 0.92)
    face?.setValue('oh', mouth * (1 - mouth) * 0.4)
    vrm.update(dt)
  }
  update(0, { mood: 'idle', intensity: 0 }, { x: 0, y: 0 }, false)
  vrm.scene.updateMatrixWorld(true)
  const head = bone('head')?.getWorldPosition(new Vector3())
  const toe = bone('leftFoot')?.getWorldPosition(new Vector3())
  if (!head || !toe) {
    throw new Error('Missing pose')
  }
  const span = head.y - toe.y
  const bounds = new Box3().setFromObject(vrm.scene)
  if (
    !Number.isFinite(span) ||
    span < 0.01 ||
    span > 100 ||
    bounds.isEmpty() ||
    !Number.isFinite(bounds.max.y)
  ) {
    throw new Error('Invalid pose')
  }
  // Frame the bust from the head joint, so accessories and outstretched hands do not shift it.
  const above = MathUtils.clamp(bounds.max.y - head.y, span * 0.105, span * 0.36) + span * 0.045
  const camera = new OrthographicCamera(-1, 1, 1, -1, span * 0.002, span * 8)
  function fit(aspect: number) {
    const height = Math.max(span * 0.52, above + span * 0.31, (span * 0.35) / aspect)
    camera.top = height / 2
    camera.bottom = -camera.top
    camera.right = (height * aspect) / 2
    camera.left = -camera.right
    camera.position.set(head!.x, head!.y + above - height / 2, head!.z + span * 3)
    camera.updateProjectionMatrix()
  }
  return { camera, fit, update }
}
