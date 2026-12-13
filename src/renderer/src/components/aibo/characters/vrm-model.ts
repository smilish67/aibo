import { at, check, container, fields, integer, list, textures, type Fields } from './VrmData'
import { checkGeometry, readAccessors } from './VrmGeometry'

export { maxVrmBytes } from './VrmData'

const bones = [
  'hips',
  'spine',
  'head',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand'
]

function checkedNodes(root: Fields) {
  const nodes = list(root.nodes, 2048, 1).map(fields)
  const scene = fields(list(root.scenes, 1, 1)[0])
  check(root.scene === undefined || root.scene === 0)
  const seen = new Set<number>()
  function visit(index: unknown, depth: number) {
    const n = integer(index, nodes.length - 1)
    check(depth <= 96 && !seen.has(n))
    seen.add(n)
    const node = nodes[n]
    check(node.camera === undefined)
    for (const [prop, size] of [
      ['matrix', 16],
      ['translation', 3],
      ['rotation', 4],
      ['scale', 3]
    ] as const) {
      if (node[prop] !== undefined) {
        check(
          list(node[prop], size, size).every((x) => typeof x === 'number' && Math.abs(x) <= 10000)
        )
      }
    }
    for (const child of list(node.children, nodes.length)) {
      visit(child, depth + 1)
    }
  }
  for (const id of list(scene.nodes, nodes.length, 1)) {
    visit(id, 1)
  }
  // Three also resolves dependencies that are not attached to the default scene.
  check(seen.size === nodes.length)
  return nodes
}

function humanoid(vrm: Fields, legacy: boolean, nodes: Fields[]) {
  const raw = fields(vrm.humanoid).humanBones
  const human = new Map<string, number>()
  const entries = legacy
    ? list(raw, 96, 1).map((item) => [fields(item).bone, fields(item).node] as const)
    : Object.entries(fields(raw)).map(([name, bone]) => [name, fields(bone).node] as const)
  check(entries.length <= 96)
  for (const [name, index] of entries) {
    check(typeof name === 'string' && !human.has(name))
    human.set(name, integer(index, nodes.length - 1))
  }
  check(bones.every((name) => human.has(name)))
  check(new Set(human.values()).size === human.size)
}

function expressions(
  vrm: Fields,
  legacy: boolean,
  nodes: Fields[],
  meshes: ReturnType<typeof checkGeometry>
) {
  let count = 0
  let total = 0
  function expression(raw: unknown) {
    const item = fields(raw)
    check(++count <= 160)
    const bindings = list(legacy ? item.binds : item.morphTargetBinds, 256)
    for (const rawBind of bindings) {
      const bind = fields(rawBind)
      const mesh = at(meshes, legacy ? bind.mesh : at(nodes, bind.node).mesh)
      integer(bind.index, mesh.targets - 1)
    }
    total += bindings.length
    for (const name of ['materialValues', 'materialColorBinds', 'textureTransformBinds']) {
      total += list(item[name], 256).length
    }
    check(total <= 2048)
  }
  if (legacy && vrm.blendShapeMaster !== undefined) {
    for (const group of list(fields(vrm.blendShapeMaster).blendShapeGroups, 160)) {
      expression(group)
    }
  }
  if (!legacy && vrm.expressions !== undefined) {
    const definitions = fields(vrm.expressions)
    for (const group of [definitions.preset, definitions.custom]) {
      if (group !== undefined) {
        for (const entry of Object.values(fields(group))) {
          expression(entry)
        }
      }
    }
  }
}

function checkAvatar(root: Fields, nodes: Fields[], meshes: ReturnType<typeof checkGeometry>) {
  const extensions = fields(root.extensions)
  const legacy = extensions.VRM !== undefined
  check(legacy !== (extensions.VRMC_vrm !== undefined))
  check(list(root.extensionsUsed, 24).includes(legacy ? 'VRM' : 'VRMC_vrm'))
  const vrm = fields(legacy ? extensions.VRM : extensions.VRMC_vrm)
  const meta = fields(vrm.meta)
  if (legacy) {
    check(vrm.specVersion === undefined || vrm.specVersion === '0.0')
    list(vrm.materialProperties, 128)
  } else {
    check(vrm.specVersion === '1.0' && meta.licenseUrl === 'https://vrm.dev/licenses/1.0/')
  }
  humanoid(vrm, legacy, nodes)
  expressions(vrm, legacy, nodes, meshes)
}

export function validateVrm(buffer: ArrayBuffer): void {
  const { root, views } = container(buffer)
  list(root.animations, 0)
  list(root.cameras, 0)
  const nodes = checkedNodes(root)
  const images = textures(root, views)
  const materials = list(root.materials, 128).map(fields)
  for (const material of materials) {
    const pbr =
      material.pbrMetallicRoughness === undefined ? {} : fields(material.pbrMetallicRoughness)
    const mtoon =
      material.extensions === undefined
        ? undefined
        : fields(material.extensions).VRMC_materials_mtoon
    for (const info of [material, pbr, mtoon === undefined ? {} : fields(mtoon)]) {
      for (const [name, value] of Object.entries(info)) {
        if (name.endsWith('Texture')) {
          at(images, fields(value).index)
        }
      }
    }
  }
  const accessors = readAccessors(root, views)
  const meshes = checkGeometry(root, nodes, accessors, materials)
  checkAvatar(root, nodes, meshes)
}
