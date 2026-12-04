/**
 * Reads Source's studio models (.mdl, versions 44 to 49): bones, sequences,
 * animations, meshes, materials and the models they include, laid out as in
 * the 2013 SDK's public/studio.h. Animations decode the way bone_setup.cpp
 * does, so a pose here is the pose the game builds.
 */

import { eulerToQuat, halfToFloat, type Quat, type Vec3 } from "./math"

export const STUDIO_ANIM_RAWPOS = 0x01
export const STUDIO_ANIM_RAWROT = 0x02
export const STUDIO_ANIM_ANIMPOS = 0x04
export const STUDIO_ANIM_ANIMROT = 0x08
export const STUDIO_ANIM_DELTA = 0x10
export const STUDIO_ANIM_RAWROT2 = 0x20
/** mstudioanimdesc_t and mstudioseqdesc_t flags. */
export const STUDIO_LOOPING = 0x0001
export const STUDIO_DELTA = 0x0004

export const BONE_SIZE = 216
export const ANIMDESC_SIZE = 100
export const SEQDESC_SIZE = 212

export interface Bone {
  index: number
  name: string
  parent: number
  pos: Vec3
  quat: Quat
  rot: Vec3
  posscale: Vec3
  rotscale: Vec3
  /** poseToBone: model space to the bone's own, for skinning. */
  poseToBone: Float64Array
  flags: number
  /** Where the bone's record starts in the file. */
  offset: number
}

export interface AnimDesc {
  index: number
  name: string
  fps: number
  flags: number
  numframes: number
  animblock: number
  animindex: number
  sectionframes: number
  sectionindex: number
  zeroframeindex: number
  offset: number
}

export interface SeqDesc {
  index: number
  label: string
  activity: string
  flags: number
  /** Animation indices, groupsize[0] × groupsize[1]. */
  anims: number[]
  groupsize: [number, number]
  /** Per-bone weights: a bone weighted 0 isn't touched by this sequence. */
  weights: number[]
  fadein: number
  fadeout: number
  offset: number
}

export interface Mesh {
  material: number
  numvertices: number
  vertexoffset: number
}

export interface SubModel {
  name: string
  numvertices: number
  vertexindex: number
  meshes: Mesh[]
}

export interface BodyPart {
  name: string
  base: number
  models: SubModel[]
}

export interface Attachment {
  name: string
  bone: number
  local: Float64Array
}

export interface Mdl {
  bytes: Uint8Array
  view: DataView
  version: number
  checksum: number
  name: string
  flags: number
  bones: Bone[]
  anims: AnimDesc[]
  seqs: SeqDesc[]
  textures: string[]
  cdtextures: string[]
  /** skins[family][ref] = texture index. */
  skins: number[][]
  bodyparts: BodyPart[]
  attachments: Attachment[]
  includes: string[]
  numanimblocks: number
  /** Where studiohdr2's linear bone table starts, or 0. */
  linearbone: number
}

const decoder = new TextDecoder("latin1")

function cstring(bytes: Uint8Array, at: number) {
  let end = at
  while (end < bytes.length && bytes[end] !== 0) end++
  return decoder.decode(bytes.subarray(at, end))
}

export function parseMdl(bytes: Uint8Array): Mdl {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const i32 = (at: number) => view.getInt32(at, true)
  const f32 = (at: number) => view.getFloat32(at, true)
  const vec = (at: number): Vec3 => [f32(at), f32(at + 4), f32(at + 8)]
  const str = (at: number) => cstring(bytes, at)

  if (i32(0) !== 0x54534449) throw new Error("Not a studio model")
  const version = i32(4)
  if (version < 44 || version > 49) throw new Error(`Model version ${version} isn't supported`)

  const bones: Bone[] = []
  for (let i = 0, at = i32(160); i < i32(156); i++, at += BONE_SIZE) {
    bones.push({
      index: i,
      name: str(at + i32(at)),
      parent: i32(at + 4),
      pos: vec(at + 32),
      quat: [f32(at + 44), f32(at + 48), f32(at + 52), f32(at + 56)],
      rot: vec(at + 60),
      posscale: vec(at + 72),
      rotscale: vec(at + 84),
      poseToBone: Float64Array.from({ length: 12 }, (_, k) => f32(at + 96 + k * 4)),
      flags: i32(at + 160),
      offset: at,
    })
  }

  const anims: AnimDesc[] = []
  for (let i = 0, at = i32(184); i < i32(180); i++, at += ANIMDESC_SIZE) {
    anims.push({
      index: i,
      name: str(at + i32(at + 4)),
      fps: f32(at + 8),
      flags: i32(at + 12),
      numframes: i32(at + 16),
      animblock: i32(at + 52),
      animindex: i32(at + 56),
      sectionindex: i32(at + 80),
      sectionframes: i32(at + 84),
      zeroframeindex: i32(at + 92),
      offset: at,
    })
  }

  const seqs: SeqDesc[] = []
  for (let i = 0, at = i32(192); i < i32(188); i++, at += SEQDESC_SIZE) {
    const groupsize: [number, number] = [i32(at + 68), i32(at + 72)]
    const animindexindex = i32(at + 60)
    const list: number[] = []
    for (let k = 0; k < groupsize[0] * groupsize[1]; k++) list.push(view.getInt16(at + animindexindex + k * 2, true))
    const weightlist = i32(at + 156)
    seqs.push({
      index: i,
      label: str(at + i32(at + 4)),
      activity: str(at + i32(at + 8)),
      flags: i32(at + 12),
      anims: list,
      groupsize,
      weights: bones.map((_, b) => f32(at + weightlist + b * 4)),
      fadein: f32(at + 104),
      fadeout: f32(at + 108),
      offset: at,
    })
  }

  const textures: string[] = []
  for (let i = 0, at = i32(208); i < i32(204); i++, at += 64) textures.push(str(at + i32(at)))
  const cdtextures: string[] = []
  for (let i = 0, at = i32(216); i < i32(212); i++, at += 4) cdtextures.push(str(i32(at)))
  const skins: number[][] = []
  const numskinref = i32(220)
  for (let f = 0; f < i32(224); f++) {
    const row: number[] = []
    for (let r = 0; r < numskinref; r++) row.push(view.getInt16(i32(228) + (f * numskinref + r) * 2, true))
    skins.push(row)
  }

  const bodyparts: BodyPart[] = []
  for (let i = 0, at = i32(236); i < i32(232); i++, at += 16) {
    const models: SubModel[] = []
    for (let m = 0, mat = at + i32(at + 12); m < i32(at + 4); m++, mat += 148) {
      const meshes: Mesh[] = []
      for (let k = 0, meshAt = mat + i32(mat + 76); k < i32(mat + 72); k++, meshAt += 116) {
        meshes.push({ material: i32(meshAt), numvertices: i32(meshAt + 8), vertexoffset: i32(meshAt + 12) })
      }
      models.push({ name: str(mat), numvertices: i32(mat + 80), vertexindex: i32(mat + 84), meshes })
    }
    bodyparts.push({ name: str(at + i32(at)), base: i32(at + 8), models })
  }

  const attachments: Attachment[] = []
  for (let i = 0, at = i32(244); i < i32(240); i++, at += 92) {
    attachments.push({
      name: str(at + i32(at)),
      bone: i32(at + 8),
      local: Float64Array.from({ length: 12 }, (_, k) => f32(at + 12 + k * 4)),
    })
  }

  const includes: string[] = []
  for (let i = 0, at = i32(340); i < i32(336); i++, at += 8) includes.push(str(at + i32(at + 4)))

  const hdr2 = version >= 47 ? i32(400) : 0
  const linearbone = hdr2 && i32(hdr2 + 16) ? hdr2 + i32(hdr2 + 16) : 0

  return {
    bytes,
    view,
    version,
    checksum: i32(8),
    name: str(12),
    flags: i32(152),
    bones,
    anims,
    seqs,
    textures,
    cdtextures,
    skins,
    bodyparts,
    attachments,
    includes,
    numanimblocks: i32(352),
    linearbone,
  }
}

/** Where a frame's data lives: the first mstudioanim_t and the frame within its section. */
export function animSection(mdl: Mdl, anim: AnimDesc, frame: number) {
  let index = anim.animindex
  let block = anim.animblock
  let local = frame
  if (anim.sectionframes) {
    let section: number
    if (anim.numframes > anim.sectionframes && frame === anim.numframes - 1) {
      local = 0
      section = Math.floor(anim.numframes / anim.sectionframes) + 1
    } else {
      section = Math.floor(frame / anim.sectionframes)
      local = frame - section * anim.sectionframes
    }
    const at = anim.offset + anim.sectionindex + section * 8
    block = mdl.view.getInt32(at, true)
    index = mdl.view.getInt32(at + 4, true)
  }
  if (block !== 0) return null // in an external .ani block
  return { at: anim.offset + index, frame: local }
}

/** Every section's first mstudioanim_t, for walking all the data of an animation. */
export function animSections(mdl: Mdl, anim: AnimDesc): number[] {
  if (!anim.sectionframes) return anim.animblock === 0 ? [anim.offset + anim.animindex] : []
  const count = Math.floor(anim.numframes / anim.sectionframes) + 2
  const out: number[] = []
  for (let s = 0; s < count; s++) {
    const at = anim.offset + anim.sectionindex + s * 8
    if (mdl.view.getInt32(at, true) === 0) out.push(anim.offset + mdl.view.getInt32(at + 4, true))
  }
  return out
}

/** ExtractAnimValue: one channel's value at a frame, before scaling. */
export function extractAnimValue(view: DataView, at: number, frame: number): number {
  if (!at) return 0
  let k = frame
  for (;;) {
    const valid = view.getUint8(at)
    const total = view.getUint8(at + 1)
    if (total === 0) return 0
    if (total > k) {
      return valid > k ? view.getInt16(at + (k + 1) * 2, true) : view.getInt16(at + valid * 2, true)
    }
    k -= total
    at += (valid + 1) * 2
  }
}

export interface AnimEntry {
  /** Where this mstudioanim_t sits. */
  at: number
  bone: number
  flags: number
}

/** The chain of per-bone records starting at `at`. */
export function animEntries(view: DataView, at: number): AnimEntry[] {
  const out: AnimEntry[] = []
  for (;;) {
    out.push({ at, bone: view.getUint8(at), flags: view.getUint8(at + 1) })
    const next = view.getInt16(at + 2, true)
    if (!next) break
    at += next
  }
  return out
}

export function quat48(view: DataView, at: number): Quat {
  const a = view.getUint16(at, true)
  const b = view.getUint16(at + 2, true)
  const c = view.getUint16(at + 4, true)
  const x = (a - 32768) / 32768
  const y = (b - 32768) / 32768
  const z = ((c & 0x7fff) - 16384) / 16384
  let w = Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))
  if (c & 0x8000) w = -w
  return [x, y, z, w]
}

export function quat64(view: DataView, at: number): Quat {
  const lo = view.getUint32(at, true)
  const hi = view.getUint32(at + 4, true)
  const bits = (BigInt(hi) << 32n) | BigInt(lo)
  const x = Number(bits & 0x1fffffn)
  const y = Number((bits >> 21n) & 0x1fffffn)
  const z = Number((bits >> 42n) & 0x1fffffn)
  const wneg = Number((bits >> 63n) & 1n)
  const qx = (x - 1048576) / 1048576.5
  const qy = (y - 1048576) / 1048576.5
  const qz = (z - 1048576) / 1048576.5
  let w = Math.sqrt(Math.max(0, 1 - qx * qx - qy * qy - qz * qz))
  if (wneg) w = -w
  return [qx, qy, qz, w]
}

export function vector48(view: DataView, at: number): Vec3 {
  return [halfToFloat(view.getUint16(at, true)), halfToFloat(view.getUint16(at + 2, true)), halfToFloat(view.getUint16(at + 4, true))]
}

/** The offsets inside an mstudioanim_t: its rotation and position data. */
export function entryLayout(entry: AnimEntry) {
  const data = entry.at + 4
  const f = entry.flags
  return {
    rotV: f & STUDIO_ANIM_ANIMROT ? data : 0,
    posV: f & STUDIO_ANIM_ANIMPOS ? data + (f & STUDIO_ANIM_ANIMROT ? 6 : 0) : 0,
    quat48: f & STUDIO_ANIM_RAWROT ? data : 0,
    quat64: f & STUDIO_ANIM_RAWROT2 ? data : 0,
    pos48: f & STUDIO_ANIM_RAWPOS ? data + (f & STUDIO_ANIM_RAWROT ? 6 : 0) + (f & STUDIO_ANIM_RAWROT2 ? 8 : 0) : 0,
  }
}

/** A channel's RLE data, or 0 when the channel is all zeros. */
export function channel(view: DataView, valuePtr: number, axis: number) {
  const off = view.getInt16(valuePtr + axis * 2, true)
  return off > 0 ? valuePtr + off : 0
}

/** CalcBoneQuaternion / CalcBonePosition for one record at one (whole) frame. */
export function decodeEntry(mdl: Mdl, entry: AnimEntry, frame: number): { pos: Vec3; quat: Quat } {
  const { view } = mdl
  const bone = mdl.bones[entry.bone]
  const lay = entryLayout(entry)
  const delta = (entry.flags & STUDIO_ANIM_DELTA) !== 0

  let quat: Quat
  if (lay.quat48) quat = quat48(view, lay.quat48)
  else if (lay.quat64) quat = quat64(view, lay.quat64)
  else if (!lay.rotV) quat = delta ? [0, 0, 0, 1] : [...bone.quat]
  else {
    const e = [0, 1, 2].map((k) => extractAnimValue(view, channel(view, lay.rotV, k), frame) * bone.rotscale[k])
    if (!delta) for (let k = 0; k < 3; k++) e[k] += bone.rot[k]
    quat = eulerToQuat(e[0], e[1], e[2])
  }

  let pos: Vec3
  if (lay.pos48) pos = vector48(view, lay.pos48)
  else if (!lay.posV) pos = delta ? [0, 0, 0] : [...bone.pos]
  else {
    pos = [0, 1, 2].map((k) => extractAnimValue(view, channel(view, lay.posV, k), frame) * bone.posscale[k]) as Vec3
    if (!delta) for (let k = 0; k < 3; k++) pos[k] += bone.pos[k]
  }
  return { pos, quat }
}

/**
 * The local pose of every bone at a whole frame of an animation: bones the
 * animation leaves out keep their bind pose. Null if the data isn't in the .mdl.
 */
export function animPose(mdl: Mdl, anim: AnimDesc, frame: number): { pos: Vec3[]; quat: Quat[] } | null {
  const f = Math.max(0, Math.min(anim.numframes - 1, Math.round(frame)))
  const where = animSection(mdl, anim, f)
  const delta = (anim.flags & STUDIO_DELTA) !== 0
  const pos: Vec3[] = mdl.bones.map((b) => (delta ? [0, 0, 0] : [...b.pos]))
  const quat: Quat[] = mdl.bones.map((b) => (delta ? [0, 0, 0, 1] : [...b.quat]))
  if (!where) return null
  for (const entry of animEntries(mdl.view, where.at)) {
    if (entry.bone >= mdl.bones.length) break
    const out = decodeEntry(mdl, entry, where.frame)
    pos[entry.bone] = out.pos
    quat[entry.bone] = out.quat
  }
  return { pos, quat }
}
