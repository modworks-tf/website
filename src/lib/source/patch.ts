/**
 * Moves a viewmodel's animations: rewrites a class's _animations.mdl so the
 * root bone of every chosen animation is carried by a transform, the way
 * decompiling, editing the root in every .smd and recompiling would.
 *
 * Each animation's per-bone data (a chain of mstudioanim_t, one per
 * section) is written again at the end of the file: the root's frames
 * decoded, transformed and encoded afresh, every other bone's record copied
 * byte for byte. The root's compression scale grows if the new poses need
 * it, so every animated root record is re-encoded with it. Nothing else in
 * the file moves; only the animations' data offsets, the root bone's scales
 * and the file's length change.
 */

import {
  STUDIO_ANIM_ANIMPOS,
  STUDIO_ANIM_ANIMROT,
  STUDIO_ANIM_DELTA,
  STUDIO_ANIM_RAWPOS,
  STUDIO_ANIM_RAWROT,
  STUDIO_ANIM_RAWROT2,
  STUDIO_DELTA,
  animEntries,
  channel,
  decodeEntry,
  entryLayout,
  type AnimDesc,
  type AnimEntry,
  type Mdl,
} from "./mdl"
import { floatToHalf, matrixQuat, quatMatrix, quatToEuler, concat, type Mat34, type Quat, type Vec3 } from "./math"

/** Where a section's data lives and how many frames it holds. */
interface Section {
  /** Byte offset (in the file) of the slot holding this section's animindex. */
  slot: number
  /** The animdesc's offset, which animindex counts from. */
  base: number
  at: number
  frames: number
}

function sectionsOf(mdl: Mdl, anim: AnimDesc): Section[] {
  const { view } = mdl
  if (!anim.sectionframes) {
    if (anim.animblock !== 0) return []
    return [{ slot: anim.offset + 56, base: anim.offset, at: anim.offset + anim.animindex, frames: anim.numframes }]
  }
  const sf = anim.sectionframes
  const count = Math.floor(anim.numframes / sf) + 2
  const out: Section[] = []
  for (let s = 0; s < count; s++) {
    const entry = anim.offset + anim.sectionindex + s * 8
    if (view.getInt32(entry, true) !== 0) continue
    // The last section holds just the final frame; the others hold their
    // frames plus the next one, which a frame between them blends towards.
    const frames = s === count - 1 ? 1 : Math.max(1, Math.min(sf, anim.numframes - 1 - s * sf) + 1)
    out.push({ slot: entry + 4, base: anim.offset, at: anim.offset + view.getInt32(entry + 4, true), frames })
  }
  return out
}

/** The bytes of one RLE channel that cover `frames` frames. */
function streamBytes(view: DataView, at: number, frames: number) {
  let p = at
  let covered = 0
  while (covered < frames && p + 2 <= view.byteLength) {
    const valid = view.getUint8(p)
    const total = view.getUint8(p + 1)
    if (total === 0) break
    covered += total
    p += (valid + 1) * 2
  }
  return new Uint8Array(view.buffer, view.byteOffset + at, Math.min(p, view.byteLength) - at)
}

/** One RLE channel of values, runs of repeats folded up. */
function encodeStream(values: Int16Array): Uint8Array {
  const out: number[] = []
  let i = 0
  while (i < values.length) {
    let same = 1
    while (i + same < values.length && same < 255 && values[i + same] === values[i]) same++
    if (same >= 3 || same === values.length - i) {
      out.push(1 | (same << 8), values[i])
      i += same
      continue
    }
    // A run of differing values, up to where a long repeat starts.
    let n = 1
    while (i + n < values.length && n < 255) {
      let rep = 1
      while (i + n + rep < values.length && rep < 3 && values[i + n + rep] === values[i + n]) rep++
      if (rep >= 3) break
      n++
    }
    out.push(n | (n << 8))
    for (let k = 0; k < n; k++) out.push(values[i + k])
    i += n
  }
  const bytes = new Uint8Array(out.length * 2)
  const v = new DataView(bytes.buffer)
  out.forEach((word, k) => v.setInt16(k * 2, word, true))
  return bytes
}

/** A record copied whole: its header, its fixed data and its RLE streams. */
function copyEntry(view: DataView, entry: AnimEntry, frames: number): Uint8Array {
  const lay = entryLayout(entry)
  const f = entry.flags
  const fixed =
    4 +
    (f & STUDIO_ANIM_RAWROT ? 6 : 0) +
    (f & STUDIO_ANIM_RAWROT2 ? 8 : 0) +
    (f & STUDIO_ANIM_ANIMROT ? 6 : 0) +
    (f & STUDIO_ANIM_RAWPOS ? 6 : 0) +
    (f & STUDIO_ANIM_ANIMPOS ? 6 : 0)
  const head = new Uint8Array(view.buffer, view.byteOffset + entry.at, fixed).slice()
  const streams: { ptr: number; axis: number; bytes: Uint8Array }[] = []
  for (const ptr of [lay.rotV, lay.posV]) {
    if (!ptr) continue
    for (let axis = 0; axis < 3; axis++) {
      const at = channel(view, ptr, axis)
      if (at) streams.push({ ptr: ptr - entry.at, axis, bytes: streamBytes(view, at, frames) })
    }
  }
  const size = fixed + streams.reduce((n, s) => n + s.bytes.length, 0)
  const out = new Uint8Array(size)
  out.set(head)
  const v = new DataView(out.buffer)
  let p = fixed
  for (const ptr of [lay.rotV, lay.posV]) if (ptr) for (let axis = 0; axis < 3; axis++) v.setInt16(ptr - entry.at + axis * 2, 0, true)
  for (const s of streams) {
    v.setInt16(s.ptr + s.axis * 2, p - s.ptr, true)
    out.set(s.bytes, p)
    p += s.bytes.length
  }
  return out
}

/** A root record from per-frame poses: raw if it never moves, RLE otherwise. */
function rootEntry(bone: number, pos: Vec3[], quat: Quat[], euler: Vec3[], basePos: Vec3, baseRot: Vec3, posscale: Vec3, rotscale: Vec3): Uint8Array {
  const still = pos.every((p, i) => i === 0 || (p[0] === pos[0][0] && p[1] === pos[0][1] && p[2] === pos[0][2] && quat[i].every((q, k) => q === quat[0][k])))
  if (still) {
    const out = new Uint8Array(4 + 8 + 6)
    const v = new DataView(out.buffer)
    v.setUint8(0, bone)
    v.setUint8(1, STUDIO_ANIM_RAWROT2 | STUDIO_ANIM_RAWPOS)
    // Quaternion64: 21 bits each of x, y and z, then the sign of w.
    const q = quat[0]
    const enc = (c: number) => BigInt(Math.max(0, Math.min(2097151, Math.trunc(c * 1048576) + 1048576)))
    const bits = enc(q[0]) | (enc(q[1]) << 21n) | (enc(q[2]) << 42n) | ((q[3] < 0 ? 1n : 0n) << 63n)
    v.setUint32(4, Number(bits & 0xffffffffn), true)
    v.setUint32(8, Number(bits >> 32n), true)
    for (let k = 0; k < 3; k++) v.setUint16(12 + k * 2, floatToHalf(pos[0][k]), true)
    return out
  }
  const channels: Int16Array[] = []
  for (let k = 0; k < 3; k++) channels.push(Int16Array.from(euler, (e) => quantize((e[k] - baseRot[k]) / (rotscale[k] || 1))))
  for (let k = 0; k < 3; k++) channels.push(Int16Array.from(pos, (p) => quantize((p[k] - basePos[k]) / (posscale[k] || 1))))
  const streams = channels.map((c) => (c.every((x) => x === 0) ? null : encodeStream(c)))
  const size = 4 + 12 + streams.reduce((n, s) => n + (s?.length ?? 0), 0)
  const out = new Uint8Array(size)
  const v = new DataView(out.buffer)
  v.setUint8(0, bone)
  v.setUint8(1, STUDIO_ANIM_ANIMROT | STUDIO_ANIM_ANIMPOS)
  let p = 16
  streams.forEach((s, i) => {
    const ptr = i < 3 ? 4 : 10
    if (s) {
      v.setInt16(ptr + (i % 3) * 2, p - ptr, true)
      out.set(s, p)
      p += s.length
    }
  })
  return out
}

const quantize = (x: number) => Math.max(-32767, Math.min(32767, Math.round(x)))

/** The RadianEuler of `q` closest to `near`, so a sequence's angles stay continuous. */
function eulerNear(q: Quat, near: Vec3): Vec3 {
  const e = quatToEuler(q)
  // The same rotation, written the other way round.
  const alt: Vec3 = [e[0] + Math.PI, Math.PI - e[1], e[2] + Math.PI]
  const wrap = (v: number, to: number) => v + 2 * Math.PI * Math.round((to - v) / (2 * Math.PI))
  const fit = (c: Vec3): Vec3 => [wrap(c[0], near[0]), wrap(c[1], near[1]), wrap(c[2], near[2])]
  const a = fit(e)
  const b = fit(alt)
  const dist = (c: Vec3) => Math.abs(c[0] - near[0]) + Math.abs(c[1] - near[1]) + Math.abs(c[2] - near[2])
  return dist(a) <= dist(b) ? a : b
}

export interface RootFrames {
  pos: Vec3[]
  quat: Quat[]
  euler: Vec3[]
}

/**
 * Patches the animations. `transformFor` gives each animation's transform
 * (a rigid matrix in model space, applied to the root bones) or null to
 * leave it where it is.
 */
export function patchAnimations(mdl: Mdl, transformFor: (anim: AnimDesc) => Mat34 | null): Uint8Array {
  const { view } = mdl
  const roots = new Set(mdl.bones.filter((b) => b.parent < 0).map((b) => b.index))

  // First pass: every section's root frames, transformed.
  interface Plan {
    section: Section
    entries: AnimEntry[]
    roots: Map<number, RootFrames>
  }
  const plans: Plan[] = []
  for (const anim of mdl.anims) {
    if (anim.flags & STUDIO_DELTA) continue
    const t = transformFor(anim)
    const tq = t ? matrixQuat(t) : null
    for (const section of sectionsOf(mdl, anim)) {
      const entries = animEntries(view, section.at)
      const frames = new Map<number, RootFrames>()
      for (const bone of roots) {
        const entry = entries.find((e) => e.bone === bone)
        if (entry && entry.flags & STUDIO_ANIM_DELTA) continue
        const bind = mdl.bones[bone]
        const pos: Vec3[] = []
        const quat: Quat[] = []
        const euler: Vec3[] = []
        let near: Vec3 = [...bind.rot]
        for (let f = 0; f < section.frames; f++) {
          // A bone the animation leaves out sits at its bind pose.
          let p: Vec3 = [...bind.pos]
          let q: Quat = [...bind.quat]
          if (entry) {
            const d = decodeEntry(mdl, entry, f)
            p = d.pos
            q = d.quat
            // Keep to the original angles where they were animated.
            const lay = entryLayout(entry)
            if (lay.rotV) {
              near = [0, 1, 2].map((k) => {
                const at = channel(view, lay.rotV, k)
                return bind.rot[k] + (at ? readValue(view, at, f) * bind.rotscale[k] : 0)
              }) as Vec3
            }
          }
          if (t && tq) {
            const m = concat(t, quatMatrix(q, p))
            p = [m[3], m[7], m[11]]
            q = normalize(matrixQuat(m))
          }
          const e = eulerNear(q, near)
          near = e
          pos.push(p)
          quat.push(q)
          euler.push(e)
        }
        frames.set(bone, { pos, quat, euler })
      }
      plans.push({ section, entries, roots: frames })
    }
  }

  // The root scales: grown to fit every animated pose, never shrunk.
  const posscale = new Map<number, Vec3>()
  const rotscale = new Map<number, Vec3>()
  for (const bone of roots) {
    const b = mdl.bones[bone]
    const ps: Vec3 = [...b.posscale]
    const rs: Vec3 = [...b.rotscale]
    for (const plan of plans) {
      const r = plan.roots.get(bone)
      if (!r || r.pos.length < 2) continue
      for (let f = 0; f < r.pos.length; f++) {
        for (let k = 0; k < 3; k++) {
          ps[k] = Math.max(ps[k], (Math.abs(r.pos[f][k] - b.pos[k]) / 32767) * 1.0001)
          rs[k] = Math.max(rs[k], (Math.abs(r.euler[f][k] - b.rot[k]) / 32767) * 1.0001)
        }
      }
    }
    posscale.set(bone, ps)
    rotscale.set(bone, rs)
  }

  // Second pass: each section's chain, written again.
  const blobs: Uint8Array[] = []
  let length = mdl.bytes.length
  const align = (n: number) => (n + 15) & ~15
  const newIndex = new Map<number, number>()
  length = align(length)
  for (const plan of plans) {
    const { section, entries } = plan
    const parts: Uint8Array[] = []
    const written = new Set<number>()
    const push = (bone: number, bytes: Uint8Array) => {
      parts.push(bytes)
      written.add(bone)
    }
    // The chain must stay in bone order, a root missing from it slotted in.
    const order = [...new Set([...entries.map((e) => e.bone), ...plan.roots.keys()])].sort((a, b) => a - b)
    for (const bone of order) {
      const r = plan.roots.get(bone)
      const entry = entries.find((e) => e.bone === bone)
      if (r) {
        const b = mdl.bones[bone]
        push(bone, rootEntry(bone, r.pos, r.quat, r.euler, b.pos, b.rot, posscale.get(bone)!, rotscale.get(bone)!))
      } else if (entry) push(bone, copyEntry(view, entry, section.frames))
    }
    // Link the chain: each record's nextoffset points at the next.
    let size = 0
    parts.forEach((part, i) => {
      const v = new DataView(part.buffer, part.byteOffset, part.byteLength)
      v.setInt16(2, i < parts.length - 1 ? part.length : 0, true)
      size += part.length
    })
    const chain = new Uint8Array(size)
    let p = 0
    for (const part of parts) {
      chain.set(part, p)
      p += part.length
    }
    newIndex.set(section.slot, length - section.base)
    blobs.push(chain)
    const padded = align(chain.length)
    if (padded > chain.length) blobs.push(new Uint8Array(padded - chain.length))
    length += padded
  }

  const out = new Uint8Array(length)
  out.set(mdl.bytes)
  let p = align(mdl.bytes.length)
  for (const blob of blobs) {
    out.set(blob, p)
    p += blob.length
  }
  const ov = new DataView(out.buffer)
  ov.setInt32(76, length, true)
  for (const [slot, index] of newIndex) ov.setInt32(slot, index, true)
  for (const bone of roots) {
    const b = mdl.bones[bone]
    const ps = posscale.get(bone)!
    const rs = rotscale.get(bone)!
    for (let k = 0; k < 3; k++) {
      ov.setFloat32(b.offset + 72 + k * 4, ps[k], true)
      ov.setFloat32(b.offset + 84 + k * 4, rs[k], true)
    }
    if (mdl.linearbone) {
      const lb = mdl.linearbone
      const psAt = lb + ov.getInt32(lb + 28, true) + bone * 12
      const rsAt = lb + ov.getInt32(lb + 32, true) + bone * 12
      for (let k = 0; k < 3; k++) {
        ov.setFloat32(psAt + k * 4, ps[k], true)
        ov.setFloat32(rsAt + k * 4, rs[k], true)
      }
    }
  }
  return out
}

function readValue(view: DataView, at: number, frame: number) {
  let k = frame
  for (;;) {
    const valid = view.getUint8(at)
    const total = view.getUint8(at + 1)
    if (total === 0) return 0
    if (total > k) return valid > k ? view.getInt16(at + (k + 1) * 2, true) : view.getInt16(at + valid * 2, true)
    k -= total
    at += (valid + 1) * 2
  }
}

function normalize(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

/** A whole local pose: every bone's position and rotation. */
export interface Pose {
  pos: Vec3[]
  quat: Quat[]
}

/**
 * Patches any bones of the animations, not just the roots. `editFor` gives
 * each animation's edit (from a frame's local pose to the new one) or null
 * to leave it alone. A bone the edit changes is written afresh from its new
 * poses for every frame; every other record is copied.
 *
 * Compression scales belong to the bone, not the animation: when a changed
 * bone's scales have to grow to fit its new poses, its scaled values
 * everywhere else (other animations, delta layers too) are re-quantised to
 * them. Raw records don't depend on scales and are copied as they are.
 */
export function patchPoses(mdl: Mdl, editFor: (anim: AnimDesc) => ((pose: Pose) => Pose) | null): Uint8Array {
  const { view } = mdl
  const EPS = 1e-5

  // First pass: each edited section's frames, and the bones they change.
  interface Plan {
    section: Section
    entries: AnimEntry[]
    changed: Map<number, RootFrames>
  }
  const plans: Plan[] = []
  for (const anim of mdl.anims) {
    const edit = anim.flags & STUDIO_DELTA ? null : editFor(anim)
    for (const section of sectionsOf(mdl, anim)) {
      const entries = animEntries(view, section.at).filter((e) => e.bone < mdl.bones.length)
      const changed = new Map<number, RootFrames>()
      if (edit) {
        const before: Pose[] = []
        const after: Pose[] = []
        for (let f = 0; f < section.frames; f++) {
          // A bone the animation leaves out sits at its bind pose.
          const pose: Pose = { pos: mdl.bones.map((b) => [...b.pos] as Vec3), quat: mdl.bones.map((b) => [...b.quat] as Quat) }
          for (const entry of entries) {
            const d = decodeEntry(mdl, entry, f)
            pose.pos[entry.bone] = d.pos
            pose.quat[entry.bone] = d.quat
          }
          before.push(pose)
          after.push(edit({ pos: pose.pos.map((p) => [...p] as Vec3), quat: pose.quat.map((q) => [...q] as Quat) }))
        }
        for (const bone of mdl.bones) {
          const i = bone.index
          const moved = after.some(
            (p, f) =>
              p.pos[i].some((v, k) => Math.abs(v - before[f].pos[i][k]) > EPS) ||
              p.quat[i].some((v, k) => Math.abs(v - before[f].quat[i][k]) > EPS)
          )
          if (!moved) continue
          const entry = entries.find((e) => e.bone === i)
          const lay = entry ? entryLayout(entry) : null
          const pos: Vec3[] = []
          const quat: Quat[] = []
          const euler: Vec3[] = []
          let near: Vec3 = [...bone.rot]
          for (let f = 0; f < section.frames; f++) {
            // Keep to the original angles where they were animated.
            if (lay?.rotV) {
              const rotV = lay.rotV
              near = [0, 1, 2].map((k) => {
                const at = channel(view, rotV, k)
                return bone.rot[k] + (at ? readValue(view, at, f) * bone.rotscale[k] : 0)
              }) as Vec3
            }
            const q = normalize(after[f].quat[i])
            const e = eulerNear(q, near)
            near = e
            pos.push(after[f].pos[i])
            quat.push(q)
            euler.push(e)
          }
          changed.set(i, { pos, quat, euler })
        }
      }
      plans.push({ section, entries, changed })
    }
  }

  // The changed bones' scales: grown to fit their new poses, never shrunk.
  const posscale = new Map<number, Vec3>()
  const rotscale = new Map<number, Vec3>()
  for (const plan of plans) {
    for (const [bone, r] of plan.changed) {
      const b = mdl.bones[bone]
      const ps = posscale.get(bone) ?? [...b.posscale]
      const rs = rotscale.get(bone) ?? [...b.rotscale]
      for (let f = 0; f < r.pos.length; f++) {
        for (let k = 0; k < 3; k++) {
          ps[k] = Math.max(ps[k], (Math.abs(r.pos[f][k] - b.pos[k]) / 32767) * 1.0001)
          rs[k] = Math.max(rs[k], (Math.abs(r.euler[f][k] - b.rot[k]) / 32767) * 1.0001)
        }
      }
      posscale.set(bone, ps)
      rotscale.set(bone, rs)
    }
  }
  /** Per bone whose scales grew: what its old values are multiplied by. */
  const grown = new Map<number, { rot: Vec3; pos: Vec3 }>()
  const ratio = (from: Vec3, to: Vec3): Vec3 => [0, 1, 2].map((k) => (to[k] ? from[k] / to[k] : 1)) as Vec3
  for (const [bone, ps] of posscale) {
    const b = mdl.bones[bone]
    const by = { rot: ratio(b.rotscale, rotscale.get(bone)!), pos: ratio(b.posscale, ps) }
    if ([...by.rot, ...by.pos].some((r) => r !== 1)) grown.set(bone, by)
  }

  // Second pass: every section with something to change, its chain written again.
  const blobs: Uint8Array[] = []
  const align = (n: number) => (n + 15) & ~15
  let length = align(mdl.bytes.length)
  const newIndex = new Map<number, number>()
  for (const { section, entries, changed } of plans) {
    const rescaled = new Set(
      entries.filter((e) => grown.has(e.bone) && !changed.has(e.bone) && e.flags & (STUDIO_ANIM_ANIMPOS | STUDIO_ANIM_ANIMROT))
    )
    if (!changed.size && !rescaled.size) continue
    const parts: Uint8Array[] = []
    // The chain must stay in bone order, a changed bone missing from it slotted in.
    const order = [...new Set([...entries.map((e) => e.bone), ...changed.keys()])].sort((a, b) => a - b)
    for (const bone of order) {
      const r = changed.get(bone)
      const entry = entries.find((e) => e.bone === bone)
      const b = mdl.bones[bone]
      if (r) parts.push(animatedEntry(bone, r, b.pos, b.rot, posscale.get(bone)!, rotscale.get(bone)!))
      else if (entry && rescaled.has(entry)) parts.push(rescaleEntry(view, entry, section.frames, grown.get(bone)!))
      else if (entry) parts.push(copyEntry(view, entry, section.frames))
    }
    let size = 0
    parts.forEach((part, i) => {
      new DataView(part.buffer, part.byteOffset, part.byteLength).setInt16(2, i < parts.length - 1 ? part.length : 0, true)
      size += part.length
    })
    const chain = new Uint8Array(size)
    let p = 0
    for (const part of parts) {
      chain.set(part, p)
      p += part.length
    }
    newIndex.set(section.slot, length - section.base)
    blobs.push(chain)
    const padded = align(chain.length)
    if (padded > chain.length) blobs.push(new Uint8Array(padded - chain.length))
    length += padded
  }

  const out = new Uint8Array(length)
  out.set(mdl.bytes)
  let p = align(mdl.bytes.length)
  for (const blob of blobs) {
    out.set(blob, p)
    p += blob.length
  }
  const ov = new DataView(out.buffer)
  ov.setInt32(76, length, true)
  for (const [slot, index] of newIndex) ov.setInt32(slot, index, true)
  for (const [bone, ps] of posscale) {
    const b = mdl.bones[bone]
    const rs = rotscale.get(bone)!
    for (let k = 0; k < 3; k++) {
      ov.setFloat32(b.offset + 72 + k * 4, ps[k], true)
      ov.setFloat32(b.offset + 84 + k * 4, rs[k], true)
    }
    if (mdl.linearbone) {
      const lb = mdl.linearbone
      const psAt = lb + ov.getInt32(lb + 28, true) + bone * 12
      const rsAt = lb + ov.getInt32(lb + 32, true) + bone * 12
      for (let k = 0; k < 3; k++) {
        ov.setFloat32(psAt + k * 4, ps[k], true)
        ov.setFloat32(rsAt + k * 4, rs[k], true)
      }
    }
  }
  return out
}

/**
 * A record from per-frame poses, always as scaled values: raw positions are
 * half floats, too coarse for a bone moved far from its bind pose.
 */
function animatedEntry(bone: number, r: RootFrames, basePos: Vec3, baseRot: Vec3, posscale: Vec3, rotscale: Vec3): Uint8Array {
  const channels: Int16Array[] = []
  for (let k = 0; k < 3; k++) channels.push(Int16Array.from(r.euler, (e) => quantize((e[k] - baseRot[k]) / (rotscale[k] || 1))))
  for (let k = 0; k < 3; k++) channels.push(Int16Array.from(r.pos, (p) => quantize((p[k] - basePos[k]) / (posscale[k] || 1))))
  const streams = channels.map((c) => (c.every((x) => x === 0) ? null : encodeStream(c)))
  const out = new Uint8Array(16 + streams.reduce((n, s) => n + (s?.length ?? 0), 0))
  const v = new DataView(out.buffer)
  v.setUint8(0, bone)
  v.setUint8(1, STUDIO_ANIM_ANIMROT | STUDIO_ANIM_ANIMPOS)
  let p = 16
  streams.forEach((s, i) => {
    const ptr = i < 3 ? 4 : 10
    if (s) {
      v.setInt16(ptr + (i % 3) * 2, p - ptr, true)
      out.set(s, p)
      p += s.length
    }
  })
  return out
}

/** A record copied with its scaled values re-quantised to its bone's grown scales. */
function rescaleEntry(view: DataView, entry: AnimEntry, frames: number, by: { rot: Vec3; pos: Vec3 }): Uint8Array {
  const lay = entryLayout(entry)
  const f = entry.flags
  const fixed =
    4 +
    (f & STUDIO_ANIM_RAWROT ? 6 : 0) +
    (f & STUDIO_ANIM_RAWROT2 ? 8 : 0) +
    (f & STUDIO_ANIM_ANIMROT ? 6 : 0) +
    (f & STUDIO_ANIM_RAWPOS ? 6 : 0) +
    (f & STUDIO_ANIM_ANIMPOS ? 6 : 0)
  const head = new Uint8Array(view.buffer, view.byteOffset + entry.at, fixed).slice()
  const hv = new DataView(head.buffer)
  const streams: { ptr: number; axis: number; bytes: Uint8Array }[] = []
  const sets: [number, Vec3][] = [
    [lay.rotV, by.rot],
    [lay.posV, by.pos],
  ]
  for (const [ptr, scale] of sets) {
    if (!ptr) continue
    for (let axis = 0; axis < 3; axis++) {
      const at = channel(view, ptr, axis)
      hv.setInt16(ptr - entry.at + axis * 2, 0, true)
      if (!at) continue
      const values = new Int16Array(frames)
      for (let k = 0; k < frames; k++) values[k] = quantize(readValue(view, at, k) * scale[axis])
      if (values.every((x) => x === 0)) continue
      streams.push({ ptr: ptr - entry.at, axis, bytes: encodeStream(values) })
    }
  }
  const out = new Uint8Array(fixed + streams.reduce((n, s) => n + s.bytes.length, 0))
  out.set(head)
  const ov = new DataView(out.buffer)
  let p = fixed
  for (const s of streams) {
    ov.setInt16(s.ptr + s.axis * 2, p - s.ptr, true)
    out.set(s.bytes, p)
    p += s.bytes.length
  }
  return out
}

