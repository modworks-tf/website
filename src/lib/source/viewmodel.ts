/**
 * A TF2 viewmodel put together as the game does it: the class's arms model,
 * posed by a sequence from its _animations.mdl (bones matched by name, as a
 * virtual model does), with the weapon's model bone-merged on top. Then
 * placed in the eye's view the way CTFViewModel::CalcViewModelView and
 * C_BaseViewModel::ApplyBoneMatrixTransform place it.
 */

import { readGeometry, type ModelGeometry } from "./geometry"
import type { GameFiles } from "./game"
import { decodeText, kvString, parseKeyValues, type KeyValues } from "./keyvalues"
import { concat, identity, quatMatrix, slerp, type Mat34, type Quat, type Vec3 } from "./math"
import { animPose, parseMdl, type Mdl, type SeqDesc } from "./mdl"
import { decodeVtf, type DecodedTexture } from "./vtf-decode"

export interface Material {
  name: string
  image: DecodedTexture | null
  alphatest: boolean
  translucent: boolean
  additive: boolean
  nocull: boolean
  /** Not drawn: glass and other screen-space effects with nothing to show here. */
  hidden: boolean
}

export interface LoadedModel {
  path: string
  mdl: Mdl
  geo: ModelGeometry
  /** Per texture slot, after the skin family picks one. */
  materials: Material[]
}

const clean = (p: string) => p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\//, "").toLowerCase()

async function readVmt(game: GameFiles, path: string, depth = 0): Promise<{ shader: string; params: KeyValues } | null> {
  const raw = await game.read(path)
  if (!raw) return null
  const kv = parseKeyValues(decodeText(raw))
  const [shader, body] = Object.entries(kv)[0] ?? []
  if (!shader || typeof body !== "object") return null
  if (shader === "patch" && depth < 4) {
    const include = kvString(body, "include")
    const base = include ? await readVmt(game, clean(include), depth + 1) : null
    if (!base) return null
    const params: KeyValues = { ...base.params }
    for (const key of ["insert", "replace"]) {
      const block = body[key]
      if (typeof block === "object") Object.assign(params, block)
    }
    return { shader: base.shader, params }
  }
  return { shader, params: body }
}

/** Shaders that bend or tint what's behind them, which the preview can't. */
const SCREEN_SHADERS = new Set(["refract", "water", "spritecard", "eyerefract"])

const truthy = (v: string | KeyValues | undefined) => typeof v === "string" && v !== "0" && v !== ""

async function loadMaterial(game: GameFiles, mdl: Mdl, name: string): Promise<Material> {
  const fallback: Material = { name, image: null, alphatest: false, translucent: false, additive: false, nocull: false, hidden: false }
  for (const dir of mdl.cdtextures.length ? mdl.cdtextures : [""]) {
    const vmt = await readVmt(game, clean(`materials/${dir}/${name}.vmt`))
    if (!vmt) continue
    const p = vmt.params
    const base = kvString(p, "$basetexture")
    // Some materials name the texture with an extension (.vtf, even .psd);
    // the engine drops it.
    const raw = base ? await game.read(clean(`materials/${base.replace(/\.[a-z0-9]+$/i, "")}.vtf`)) : null
    return {
      name,
      image: raw ? decodeVtf(raw, 1024) : null,
      alphatest: truthy(p["$alphatest"]),
      translucent: truthy(p["$translucent"]) || truthy(p["$additive"]),
      additive: truthy(p["$additive"]),
      nocull: truthy(p["$nocull"]),
      hidden: SCREEN_SHADERS.has(vmt.shader),
    }
  }
  return fallback
}

export async function loadModel(game: GameFiles, path: string, skin = 0): Promise<LoadedModel | null> {
  const base = clean(path).replace(/\.mdl$/, "")
  const [mdlBytes, vvd, vtx] = await Promise.all([game.read(`${base}.mdl`), game.read(`${base}.vvd`), game.read(`${base}.dx90.vtx`)])
  if (!mdlBytes || !vvd || !vtx) return null
  const mdl = parseMdl(mdlBytes)
  const geo = readGeometry(mdl, vvd, vtx)
  const family = mdl.skins[Math.min(skin, mdl.skins.length - 1)] ?? mdl.textures.map((_, i) => i)
  const materials = await Promise.all(
    mdl.textures.map((_, i) => {
      const t = family[i] ?? i
      return loadMaterial(game, mdl, mdl.textures[t] ?? mdl.textures[i])
    })
  )
  return { path: base, mdl, geo, materials }
}

/** A sequence's local pose at a point in its cycle (0 to 1), frames blended as the engine does. */
export function sequencePose(anims: Mdl, seq: SeqDesc, cycle: number): { pos: Vec3[]; quat: Quat[] } | null {
  const anim = anims.anims[seq.anims[0]]
  if (!anim) return null
  const frame = Math.max(0, Math.min(1, cycle)) * Math.max(0, anim.numframes - 1)
  const f0 = Math.floor(frame)
  const s = frame - f0
  const a = animPose(anims, anim, f0)
  if (!a) return null
  if (s < 0.001 || f0 + 1 >= anim.numframes) return a
  const b = animPose(anims, anim, f0 + 1)
  if (!b) return a
  return {
    pos: a.pos.map((p, i) => [p[0] + (b.pos[i][0] - p[0]) * s, p[1] + (b.pos[i][1] - p[1]) * s, p[2] + (b.pos[i][2] - p[2]) * s] as Vec3),
    quat: a.quat.map((q, i) => slerp(q, b.quat[i], s)),
  }
}

/**
 * The arms' bones in model space. `rootTransform` moves the root bones, as
 * the patched animations will.
 */
export function armsBones(arms: Mdl, anims: Mdl, pose: { pos: Vec3[]; quat: Quat[] } | null, rootTransform: Mat34 | null): Mat34[] {
  const byName = new Map(anims.bones.map((b) => [b.name.toLowerCase(), b.index]))
  const out: Mat34[] = []
  for (const bone of arms.bones) {
    const src = byName.get(bone.name.toLowerCase())
    const pos = pose && src !== undefined ? pose.pos[src] : bone.pos
    const quat = pose && src !== undefined ? pose.quat[src] : bone.quat
    let local = quatMatrix(quat, pos)
    if (bone.parent < 0) {
      if (rootTransform) local = concat(rootTransform, local)
      out.push(local)
    } else out.push(concat(out[bone.parent], local))
  }
  return out
}

/** A bone-merged model's bones: those named like the parent's follow them, the rest hang off their parent at bind pose. */
export function mergedBones(model: Mdl, parent: Mdl, parentBones: Mat34[]): Mat34[] {
  const byName = new Map(parent.bones.map((b) => [b.name.toLowerCase(), b.index]))
  const out: Mat34[] = []
  for (const bone of model.bones) {
    const match = byName.get(bone.name.toLowerCase())
    if (match !== undefined) out.push(parentBones[match])
    else {
      const local = quatMatrix(bone.quat, bone.pos)
      out.push(bone.parent < 0 ? local : concat(out[bone.parent], local))
    }
  }
  return out
}

const held = new WeakMap<LoadedModel, WeakMap<Mdl, LoadedModel>>()

/**
 * What of a bone-merged weapon the hands hold: the triangles on bones that
 * follow the arms (named like one of theirs, or hanging off one that is).
 * Bones that follow nothing sit at the model's origin, which in a
 * viewmodel is the eye. The Thermal Thruster's backpack is built that way;
 * its viewmodel is two hand grips, with the tank and rockets on bones of
 * their own, wrapped round the eye where the game doesn't show them.
 * Returns the model itself when every bone follows the arms.
 */
export function heldPart(model: LoadedModel, parent: Mdl): LoadedModel {
  let byParent = held.get(model)
  const hit = byParent?.get(parent)
  if (hit) return hit
  const names = new Set(parent.bones.map((b) => b.name.toLowerCase()))
  const follows: boolean[] = []
  for (const b of model.mdl.bones) follows.push(names.has(b.name.toLowerCase()) || (b.parent >= 0 && follows[b.parent]))
  let out = model
  if (!follows.every(Boolean)) {
    const { geo } = model
    const ok = (v: number) => [0, 1, 2].every((k) => !geo.weights[v * 3 + k] || follows[geo.bones[v * 3 + k]])
    let dropped = false
    const parts = geo.parts
      .map((p) => {
        const keep: number[] = []
        for (let t = 0; t < p.indices.length; t += 3) {
          if (ok(p.indices[t]) && ok(p.indices[t + 1]) && ok(p.indices[t + 2])) keep.push(p.indices[t], p.indices[t + 1], p.indices[t + 2])
          else dropped = true
        }
        return { material: p.material, indices: Uint32Array.from(keep) }
      })
      .filter((p) => p.indices.length > 0)
    // A loose bone with nothing drawn on it (a festive weapon's lights) changes nothing.
    if (dropped) out = { ...model, geo: { ...geo, parts } }
  }
  if (!byParent) held.set(model, (byParent = new WeakMap()))
  byParent.set(parent, out)
  return out
}

/** Skins a model's vertices into `place`'s space (the view, for a viewmodel). */
export function skin(model: LoadedModel, bones: Mat34[], place: Mat34, positions: Float32Array, normals: Float32Array) {
  const { geo, mdl } = model
  const mats = mdl.bones.map((b, i) => concat(place, concat(bones[i] ?? identity(), b.poseToBone)))
  const n = geo.positions.length / 3
  const m = new Float64Array(12)
  for (let v = 0; v < n; v++) {
    m.fill(0)
    for (let k = 0; k < 3; k++) {
      const w = geo.weights[v * 3 + k]
      if (!w) continue
      const b = mats[geo.bones[v * 3 + k]]
      if (!b) continue
      for (let j = 0; j < 12; j++) m[j] += b[j] * w
    }
    const x = geo.positions[v * 3], y = geo.positions[v * 3 + 1], z = geo.positions[v * 3 + 2]
    positions[v * 3] = m[0] * x + m[1] * y + m[2] * z + m[3]
    positions[v * 3 + 1] = m[4] * x + m[5] * y + m[6] * z + m[7]
    positions[v * 3 + 2] = m[8] * x + m[9] * y + m[10] * z + m[11]
    const nx = geo.normals[v * 3], ny = geo.normals[v * 3 + 1], nz = geo.normals[v * 3 + 2]
    normals[v * 3] = m[0] * nx + m[1] * ny + m[2] * nz
    normals[v * 3 + 1] = m[4] * nx + m[5] * ny + m[6] * nz
    normals[v * 3 + 2] = m[8] * nx + m[9] * ny + m[10] * nz
  }
}

/**
 * Where the viewmodel sits in the eye's view (eye angles level):
 * tf_use_min_viewmodels' offset along forward, right and up, then
 * cl_flipviewmodels mirroring it left to right.
 */
export function viewPlacement(minOffset: Vec3 | null, flip: boolean): Mat34 {
  const m = identity()
  if (minOffset) {
    m[3] = minOffset[0]
    m[7] = -minOffset[1]
    m[11] = minOffset[2]
  }
  if (flip) for (let j = 0; j < 4; j++) m[4 + j] = -m[4 + j]
  return m
}

/**
 * The horizontal field of view the viewmodel is drawn with: viewmodel_fov
 * is for a 4:3 screen, widened for this one (ScaleFOVByWidthRatio).
 */
export function viewmodelFov(viewmodelFovSetting: number, aspect: number) {
  const t = Math.tan((viewmodelFovSetting * Math.PI) / 360) * aspect * 0.75
  return (Math.atan(t) * 360) / Math.PI
}
