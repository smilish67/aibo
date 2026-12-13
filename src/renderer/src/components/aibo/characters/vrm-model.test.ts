import { expect, it } from 'vitest'
import { validateVrm } from './vrm-model'

const names = [
  'hips',
  'spine',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot'
]
const links = [
  [1, 9, 12],
  [2, 3, 6],
  [],
  [4],
  [5],
  [],
  [7],
  [8],
  [],
  [10],
  [11],
  [],
  [13],
  [14],
  []
]
const position = { count: 3, bufferView: 0, type: 'VEC3', componentType: 5126 }
const primitive = { attributes: { POSITION: 0 } }
const geometry = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)

function avatar(version: 0 | 1) {
  const rig = names.map((bone, node) => ({ bone, node }))
  const humanBones =
    version === 0 ? rig : Object.fromEntries(rig.map(({ bone, node }) => [bone, { node }]))
  const extension = version === 0 ? 'VRM' : 'VRMC_vrm'
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: names.map((name, i) => ({ name, children: links[i], mesh: i === 2 ? 0 : undefined })),
    meshes: [{ primitives: [primitive] }],
    accessors: [position],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    extensionsUsed: [extension],
    extensions: {
      [extension]: {
        humanoid: { humanBones },
        specVersion: version === 0 ? '0.0' : '1.0',
        meta:
          version === 0
            ? { title: 'Triangle' }
            : { name: 'Triangle', licenseUrl: 'https://vrm.dev/licenses/1.0/' }
      }
    }
  }
}

function glb(fields: object, binary: Uint8Array = geometry) {
  const json = new TextEncoder().encode(
    JSON.stringify({ buffers: [{ byteLength: binary.length }], ...fields })
  )
  const length = Math.ceil(json.length / 4) * 4
  const bin = Math.ceil(binary.length / 4) * 4
  const buffer = new ArrayBuffer(28 + length + bin)
  const view = new DataView(buffer)
  const write = (i: number, n: number) => view.setUint32(i, n, true)
  write(0, 0x46546c67)
  write(4, 2)
  write(8, buffer.byteLength)
  write(12, length)
  write(16, 0x4e4f534a)
  const text = new Uint8Array(buffer, 20, length)
  text.fill(32)
  text.set(json)
  write(20 + length, bin)
  write(24 + length, 0x004e4942)
  new Uint8Array(buffer, 28 + length).set(binary)
  return buffer
}

it('accepts only complete local GLB 2 containers with a VRM 0 or 1 humanoid', () => {
  expect(() => validateVrm(glb(avatar(0)))).not.toThrow()
  const model = avatar(1)
  expect(() => validateVrm(glb(model))).not.toThrow()
  for (const offset of [0, 4, 8, 12, 16]) {
    const damaged = glb(model)
    new DataView(damaged).setUint32(offset, 0, true)
    expect(() => validateVrm(damaged)).toThrow()
  }
  expect(() => validateVrm(glb({ ...model, extensions: { VRMC_vrm: {} } }))).toThrow()
  const duplicate = avatar(0)
  duplicate.extensions.VRM.humanoid.humanBones = names.map((bone) => ({ bone, node: 0 }))
  expect(() => validateVrm(glb(duplicate))).toThrow()
  model.nodes[2].children = [0]
  expect(() => validateVrm(glb(model))).toThrow()
})

it('rejects URI dependencies, unsafe metadata keys, embedded vector documents and compressed extensions', () => {
  for (const uri of [
    'https://invalid.example/avatar.png',
    '../file.png',
    'data:image/png;base64,AA==',
    'blob:other'
  ]) {
    expect(() => validateVrm(glb({ ...avatar(1), buffers: [{ byteLength: 36, uri }] }))).toThrow()
  }
  for (const fields of [
    { images: [{ bufferView: 0, mimeType: 'image/svg+xml' }] },
    { extensionsUsed: ['VRMC_vrm', 'EXT_mesh_gpu_instancing'] },
    { extras: { child: { uri: 'file:///document' } } },
    { extras: { ['__proto__']: { value: true } } }
  ]) {
    expect(() => validateVrm(glb({ ...avatar(1), ...fields }))).toThrow()
  }
})

it('checks pixel limits before decoding embedded textures', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  )
  const model = avatar(1)
  const textured = {
    ...model,
    images: [{ mimeType: 'image/png', bufferView: 1 }],
    bufferViews: [...model.bufferViews, { buffer: 0, byteLength: png.length, byteOffset: 36 }]
  }
  const input = () => validateVrm(glb(textured, Buffer.concat([geometry, png])))
  expect(input).not.toThrow()
  png.writeUInt32BE(65535, 16)
  expect(input).toThrow()
})

it('bounds dense and sparse allocations, binary ranges and repeated draw costs', () => {
  const model = avatar(1)
  const sparse = {
    count: 1,
    indices: { componentType: 5121, bufferView: 0 },
    values: { bufferView: 0 }
  }
  const compressed = { type: 'VEC3', componentType: 5126, count: 1500000, sparse }
  for (const shape of [
    { accessors: [{ ...position, count: 4294967295 }] },
    { accessors: [{ ...position, byteOffset: 4 }] },
    { accessors: [position, ...Array.from({ length: 6 }, () => ({ ...compressed }))] },
    { accessors: [{ ...position, sparse: { ...sparse, count: 2 } }] },
    { bufferViews: [{ buffer: 0, byteLength: 40 }] },
    {
      meshes: [
        {
          primitives: [
            { ...primitive, targets: Array.from({ length: 97 }, () => ({ POSITION: 0 })) }
          ]
        }
      ]
    },
    {
      meshes: [{ primitives: Array.from({ length: 128 }, () => ({ ...primitive })) }],
      nodes: model.nodes.map((n) => ({ ...n, mesh: 0 }))
    }
  ]) {
    expect(() => validateVrm(glb({ ...model, ...shape }))).toThrow()
  }
})
