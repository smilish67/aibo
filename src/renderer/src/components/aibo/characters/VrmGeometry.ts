import { at, check, fields, integer, list, type Fields, type Views } from './VrmData'

const widths = new Map([
  ['SCALAR', 1],
  ['VEC2', 2],
  ['VEC3', 3],
  ['VEC4', 4],
  ['MAT4', 16]
])
const components = new Map([
  [5120, 1],
  [5121, 1],
  [5122, 2],
  [5123, 2],
  [5125, 4],
  [5126, 4]
])
const unsigned = new Set([5121, 5123, 5125])

function range(
  views: Views,
  item: Fields,
  count: number,
  width: number,
  bytes: number,
  sparse = false
) {
  const { data, stride } = at(views, item.bufferView)
  const offset = integer(item.byteOffset ?? 0, data.byteLength)
  const step = stride || width * bytes
  check(!sparse || !stride)
  check((data.byteOffset + offset) % bytes === 0 && offset % bytes === 0 && step >= width * bytes)
  check(offset + (count - 1) * step + width * bytes <= data.byteLength)
  return { data, offset, step }
}

function indexAt({ data, offset, step }: ReturnType<typeof range>, i: number, bytes: number) {
  const p = offset + i * step
  if (bytes === 1) {
    return data.getUint8(p)
  }
  return bytes === 2 ? data.getUint16(p, true) : data.getUint32(p, true)
}

export function readAccessors(root: Fields, views: Views) {
  let allocated = 0
  return list(root.accessors, 8192, 1).map((row) => {
    const item = fields(row)
    const count = integer(item.count, 1800000, 1)
    const component = integer(item.componentType, 5126, 5120)
    const bytes = components.get(component)
    const width = typeof item.type === 'string' && widths.get(item.type)
    check(bytes && width)
    const base = item.bufferView === undefined ? undefined : range(views, item, count, width, bytes)
    // Sparse arrays can allocate a full zero-filled buffer, even for one stored delta.
    allocated += count * (base?.step ?? width * bytes) * (item.sparse && base ? 2 : 1)
    check(allocated <= 96 * 1024 * 1024)
    if (item.sparse !== undefined) {
      check(width <= 4)
      const sparse = fields(item.sparse)
      const n = integer(sparse.count, count, 1)
      const indices = fields(sparse.indices)
      const kind = integer(indices.componentType, 5125, 5121)
      const size = components.get(kind)
      check(unsigned.has(kind) && size)
      const indicesRange = range(views, indices, n, 1, size, true)
      range(views, fields(sparse.values), n, width, bytes, true)
      let previous = -1
      for (let i = 0; i < n; i++) {
        const index = indexAt(indicesRange, i, size)
        check(index > previous && index < count)
        previous = index
      }
    } else {
      check(base)
    }
    return { width, component, bytes, count, base, sparse: !!item.sparse }
  })
}

type Accessors = ReturnType<typeof readAccessors>
type Cost = { vertices: number; indices: number; morphs: number; draws: number }

function charge(cost: Cost, other: Cost) {
  cost.vertices += other.vertices
  cost.indices += other.indices
  cost.morphs += other.morphs
  cost.draws += other.draws
  check(
    cost.vertices <= 400000 &&
      cost.indices <= 1800000 &&
      cost.morphs <= 6000000 &&
      cost.draws <= 256
  )
}

function attributes(accessors: Accessors, raw: unknown, count: number, morph: boolean) {
  const attributes = Object.entries(fields(raw))
  check(attributes.length > 0 && attributes.length <= 12)
  for (const [name, id] of attributes) {
    const accessor = at(accessors, id)
    check(accessor.count === count)
    if (morph || name === 'POSITION' || name === 'NORMAL') {
      check(
        /^(?:NORMAL|POSITION|TANGENT)$/u.test(name) &&
          accessor.width === 3 &&
          accessor.component === 5126
      )
    } else if (/^TEXCOORD_[0-3]$/u.test(name)) {
      check(accessor.width === 2)
    } else if (name === 'COLOR_0') {
      check(accessor.width === 3 || accessor.width === 4)
    } else {
      check(/^(?:TANGENT|JOINTS_0|WEIGHTS_0)$/u.test(name) && accessor.width === 4)
    }
  }
}

function emptyCost(): Cost {
  return { vertices: 0, indices: 0, morphs: 0, draws: 0 }
}

export function checkGeometry(
  root: Fields,
  nodes: Fields[],
  accessors: Accessors,
  materials: Fields[]
) {
  const definition = emptyCost()
  const meshes = list(root.meshes, 128, 1).map((row) => {
    const mesh = fields(row)
    const cost = emptyCost()
    const weights = list(mesh.weights, 96)
    let targets: number | undefined
    for (const value of list(mesh.primitives, 128, 1)) {
      const prim = fields(value)
      check(prim.mode === undefined || prim.mode === 4)
      if (prim.material !== undefined) {
        at(materials, prim.material)
      }
      const vertices = at(accessors, fields(prim.attributes).POSITION).count
      const deltas = list(prim.targets, 96)
      targets ??= deltas.length
      check(targets === deltas.length)
      const index = prim.indices === undefined ? undefined : at(accessors, prim.indices)
      const indices = index?.count ?? vertices
      check(indices % 3 === 0 && vertices >= 3)
      const budget = { vertices, indices, morphs: vertices * targets, draws: 1 }
      charge(definition, budget)
      charge(cost, budget)
      if (index) {
        check(index.width === 1 && unsigned.has(index.component) && index.base && !index.sparse)
        for (let i = 0; i < indices; i++) {
          check(indexAt(index.base, i, index.bytes) < vertices)
        }
      }
      attributes(accessors, prim.attributes, vertices, false)
      for (const delta of deltas) {
        attributes(accessors, delta, vertices, true)
      }
    }
    check(!weights.length || weights.length === targets)
    return { cost, targets: targets ?? 0 }
  })
  const skins = list(root.skins, 128).map((row) => {
    const skin = fields(row)
    if (skin.skeleton !== undefined) {
      at(nodes, skin.skeleton)
    }
    const joints = list(skin.joints, 512, 1)
    for (const joint of joints) {
      at(nodes, joint)
    }
    if (skin.inverseBindMatrices !== undefined) {
      const matrices = at(accessors, skin.inverseBindMatrices)
      check(
        matrices.width === 16 && matrices.component === 5126 && matrices.count === joints.length
      )
    }
    return joints.length
  })
  let bones = 0
  const rendered = emptyCost()
  for (const node of nodes) {
    if (node.skin !== undefined) {
      bones += at(skins, node.skin)
      check(node.mesh !== undefined && bones <= 8192)
    }
    if (node.mesh === undefined) {
      continue
    }
    const mesh = at(meshes, node.mesh)
    charge(rendered, mesh.cost)
    if (node.weights !== undefined) {
      list(node.weights, mesh.targets, mesh.targets)
    }
  }
  check(rendered.vertices > 0)
  return meshes
}
