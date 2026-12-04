/**
 * A studio model's triangles: vertices from its .vvd (with LOD 0's fixups),
 * triangles from its .dx90.vtx, split per material. Layouts per the 2013
 * SDK's studio.h (vertexFileHeader_t, mstudiovertex_t) and optimize.h.
 */

import type { Mdl } from "./mdl"

export interface MeshPart {
  /** Index into the model's textures, before the skin picks one. */
  material: number
  /** Indices into the model's vertex arrays. */
  indices: Uint32Array
}

export interface ModelGeometry {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  /** Up to three bones per vertex. */
  bones: Uint8Array
  weights: Float32Array
  parts: MeshPart[]
}

const VERTEX_SIZE = 48

export function readGeometry(mdl: Mdl, vvd: Uint8Array, vtx: Uint8Array, bodygroups: number[] = []): ModelGeometry {
  const vv = new DataView(vvd.buffer, vvd.byteOffset, vvd.byteLength)
  if (vv.getInt32(0, true) !== 0x56534449) throw new Error("Not a .vvd file")
  const numFixups = vv.getInt32(48, true)
  const fixupStart = vv.getInt32(52, true)
  const vertexStart = vv.getInt32(56, true)
  const lod0Count = vv.getInt32(16, true)

  // LOD 0's vertices, in the order the model counts them.
  const order: number[] = []
  if (numFixups) {
    for (let i = 0; i < numFixups; i++) {
      const at = fixupStart + i * 12
      const lod = vv.getInt32(at, true)
      if (lod < 0) continue
      const src = vv.getInt32(at + 4, true)
      const n = vv.getInt32(at + 8, true)
      for (let k = 0; k < n; k++) order.push(src + k)
    }
  } else for (let i = 0; i < lod0Count; i++) order.push(i)

  const count = order.length
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  const bones = new Uint8Array(count * 3)
  const weights = new Float32Array(count * 3)
  order.forEach((src, i) => {
    const at = vertexStart + src * VERTEX_SIZE
    const numBones = vv.getUint8(at + 15)
    for (let k = 0; k < 3; k++) {
      weights[i * 3 + k] = k < numBones ? vv.getFloat32(at + k * 4, true) : 0
      bones[i * 3 + k] = k < numBones ? vv.getUint8(at + 12 + k) : 0
      positions[i * 3 + k] = vv.getFloat32(at + 16 + k * 4, true)
      normals[i * 3 + k] = vv.getFloat32(at + 28 + k * 4, true)
    }
    uvs[i * 2] = vv.getFloat32(at + 40, true)
    uvs[i * 2 + 1] = vv.getFloat32(at + 44, true)
  })

  const xv = new DataView(vtx.buffer, vtx.byteOffset, vtx.byteLength)
  const byMaterial = new Map<number, number[]>()
  const numBodyParts = xv.getInt32(28, true)
  const bodyPartAt = xv.getInt32(32, true)
  for (let bp = 0; bp < Math.min(numBodyParts, mdl.bodyparts.length); bp++) {
    const bpAt = bodyPartAt + bp * 8
    const part = mdl.bodyparts[bp]
    const choice = Math.min(bodygroups[bp] ?? 0, part.models.length - 1)
    const modelAt = bpAt + xv.getInt32(bpAt + 4, true) + choice * 8
    const model = part.models[choice]
    const lodAt = modelAt + xv.getInt32(modelAt + 4, true) // LOD 0
    const numMeshes = xv.getInt32(lodAt, true)
    const meshBase = lodAt + xv.getInt32(lodAt + 4, true)
    for (let m = 0; m < Math.min(numMeshes, model.meshes.length); m++) {
      const meshAt = meshBase + m * 9
      const mesh = model.meshes[m]
      const vertexBase = model.vertexindex / VERTEX_SIZE + mesh.vertexoffset
      const list = byMaterial.get(mesh.material) ?? []
      byMaterial.set(mesh.material, list)
      const numGroups = xv.getInt32(meshAt, true)
      const groupBase = meshAt + xv.getInt32(meshAt + 4, true)
      for (let g = 0; g < numGroups; g++) {
        const sgAt = groupBase + g * 25
        const vertsAt = sgAt + xv.getInt32(sgAt + 4, true)
        const numIndices = xv.getInt32(sgAt + 8, true)
        const indicesAt = sgAt + xv.getInt32(sgAt + 12, true)
        const numStrips = xv.getInt32(sgAt + 16, true)
        const stripBase = sgAt + xv.getInt32(sgAt + 20, true)
        const vertex = (i: number) => vertexBase + xv.getUint16(vertsAt + xv.getUint16(indicesAt + i * 2, true) * 9 + 4, true)
        for (let s = 0; s < numStrips; s++) {
          const stAt = stripBase + s * 27
          const n = xv.getInt32(stAt, true)
          const first = xv.getInt32(stAt + 4, true)
          const flags = xv.getUint8(stAt + 18)
          if (flags & 2) {
            for (let i = 0; i + 2 < n; i++) {
              const a = vertex(first + i), b = vertex(first + i + 1), c = vertex(first + i + 2)
              if (i & 1) list.push(a, c, b)
              else list.push(a, b, c)
            }
          } else {
            for (let i = 0; i + 2 < n; i += 3) list.push(vertex(first + i), vertex(first + i + 1), vertex(first + i + 2))
          }
        }
        if (!numStrips) for (let i = 0; i + 2 < numIndices; i += 3) list.push(vertex(i), vertex(i + 1), vertex(i + 2))
      }
    }
  }
  const parts = [...byMaterial].filter(([, l]) => l.length).map(([material, l]) => ({ material, indices: Uint32Array.from(l) }))
  return { positions, normals, uvs, bones, weights, parts }
}
