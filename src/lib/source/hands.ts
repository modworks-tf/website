/**
 * Hiding a viewmodel's hands for some weapons and not others.
 *
 * A class has one arms model for every weapon, so taking its mesh away
 * (what invisible-hands packs do) takes the hands off every weapon. But
 * each weapon plays its own animations, and in them the weapon hangs off
 * the hand: weapon_bone and its kin are children of bip_hand_R and
 * bip_hand_L. So the hands are hidden in the animations instead: every bone
 * the arms' skin is weighted to is carried well behind the eye, and the
 * bones hanging off them (the weapon's) are carried back to exactly where
 * they were.
 *
 * The game doesn't play the frames as they're stored: it blends between
 * them (and between sequences, as one fades into the next) bone by bone,
 * positions in straight lines and rotations on their own. So the moved
 * bones keep no rotation of their own: each hidden bone turns exactly as
 * the shown bone above it does. The weapon then sits under the hidden
 * chain by translations alone, and translations add up the same whether
 * they're blended first or after: the offset that carries the hands off
 * cancels out of the weapon's place in every blend, as it does on every
 * stored frame. If the hidden bones kept their turns, the weapon's way back
 * from 100 units off would turn with the hand, and every blend would cut
 * across that circle, swinging the weapon about between frames.
 */

import type { GameFiles } from "./game"
import { readGeometry } from "./geometry"
import { quatMatrix, concat, invert, matrixQuat, type Mat34, type Quat, type Vec3 } from "./math"
import { parseMdl, type Mdl } from "./mdl"
import type { Pose } from "./patch"

/**
 * Where hidden hands go, in the viewmodel's space (x forward, z up): behind
 * the eye and below it, out of any view. Far enough to clear the arms'
 * reach, near enough that the compression scales the moved bones need stay
 * fine (a few thousandths of a unit).
 */
export const HIDDEN_OFFSET: Vec3 = [-100, 0, -50]

export interface HandsRig {
  /** Per bone of the animations model: is it part of the hands? */
  hidden: boolean[]
  parents: number[]
}

/**
 * The hands' bones, by the animations model's numbering: every bone the
 * arms' skin is weighted to in any bodygroup (the Gunslinger is one), except
 * by props drawn with the arms, such as Soldier's rocket, which keep their
 * place. Null if the arms can't be read.
 */
export async function handsRig(game: GameFiles, armsPath: string, anims: Mdl): Promise<HandsRig | null> {
  const base = armsPath.replace(/\.mdl$/i, "")
  const [mdlBytes, vvd, vtx] = await Promise.all([game.read(`${base}.mdl`), game.read(`${base}.vvd`), game.read(`${base}.dx90.vtx`)])
  if (!mdlBytes || !vvd || !vtx) return null
  const arms = parseMdl(mdlBytes)
  const skinned = new Set<string>()
  const prop = (material: number) => /^models[\/]weapons[\/]/i.test(arms.textures[material] ?? "")
  arms.bodyparts.forEach((part, b) => {
    part.models.forEach((_, m) => {
      const groups = arms.bodyparts.map((_, i) => (i === b ? m : 0))
      const geo = readGeometry(arms, vvd, vtx, groups)
      for (const p of geo.parts) {
        if (prop(p.material)) continue
        for (const v of p.indices) {
          for (let k = 0; k < 3; k++) if (geo.weights[v * 3 + k] > 0) skinned.add(arms.bones[geo.bones[v * 3 + k]]?.name.toLowerCase() ?? "")
        }
      }
    })
  })
  return {
    hidden: anims.bones.map((b) => b.parent >= 0 && skinned.has(b.name.toLowerCase())),
    parents: anims.bones.map((b) => b.parent),
  }
}

/** A direction in model space, in the frame of `m` (its rotation, transposed). */
const unrotate = (m: Mat34, o: Vec3): Vec3 => [
  m[0] * o[0] + m[4] * o[1] + m[8] * o[2],
  m[1] * o[0] + m[5] * o[1] + m[9] * o[2],
  m[2] * o[0] + m[6] * o[1] + m[10] * o[2],
]

const NO_TURN: Quat = [0, 0, 0, 1]

/**
 * A local pose with the hands carried to HIDDEN_OFFSET and everything else
 * where it was in the model's space. A hidden bone under a shown one moves
 * by the offset, in its parent's frame; one under a hidden bone keeps its
 * place relative to that bone; neither turns. A shown bone under a hidden
 * one is put back where it was.
 */
export function hideHands(rig: HandsRig, pose: Pose): Pose {
  const n = pose.pos.length
  const before: Mat34[] = []
  const after: Mat34[] = []
  const pos = pose.pos.map((p) => [...p] as Vec3)
  const quat = pose.quat.map((q) => [...q] as Quat)
  for (let i = 0; i < n; i++) {
    const p = rig.parents[i]
    const local = quatMatrix(pose.quat[i], pose.pos[i])
    before.push(p >= 0 ? concat(before[p], local) : local)
    const hidden = rig.hidden[i] ?? false
    const parentHidden = p >= 0 ? (rig.hidden[p] ?? false) : false
    if (hidden && !parentHidden) {
      const o = p >= 0 ? unrotate(after[p], HIDDEN_OFFSET) : HIDDEN_OFFSET
      pos[i] = [pose.pos[i][0] + o[0], pose.pos[i][1] + o[1], pose.pos[i][2] + o[2]]
      quat[i] = [...NO_TURN]
    } else if (hidden) {
      const b = before[i]
      const a = before[p]
      pos[i] = unrotate(after[p], [b[3] - a[3], b[7] - a[7], b[11] - a[11]])
      quat[i] = [...NO_TURN]
    } else if (parentHidden) {
      const m = concat(invert(after[p]), before[i])
      pos[i] = [m[3], m[7], m[11]]
      quat[i] = matrixQuat(m)
    }
    const moved = quatMatrix(quat[i], pos[i])
    after.push(p >= 0 ? concat(after[p], moved) : moved)
  }
  return { pos, quat }
}
