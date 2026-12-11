/**
 * The No Hands tool's link to the player's game: the Viewmodel Editor's
 * session (their TF2 files, each class's weapon groups) plus each class's
 * hands, and turning choices into a .vpk.
 */

import type { FileLookup } from "@/lib/source/game"
import { handsRig, hideHands, type HandsRig } from "@/lib/source/hands"
import { parseMdl, type SeqDesc } from "@/lib/source/mdl"
import { patchPoses } from "@/lib/source/patch"
import { armsName, CLASSES, type TfClass, type WeaponGroup } from "@/lib/source/tf-items"
import { animationsPath, isZero, MARKERS, packVpk, Session, type ClassData, type ClassSettings, type Settings as ViewmodelSettings } from "../viewmodel/session"

/** A class's choices: true keeps the hands. */
export interface ClassHands {
  /** For every weapon without its own choice, and the sequences no weapon owns. */
  all: boolean
  /** Weapon groups with their own, by group id. */
  groups: Record<string, boolean>
}

export type HandsSettings = Partial<Record<TfClass, ClassHands>>

/** A class nobody has touched: no hands anywhere. */
export const UNTOUCHED: ClassHands = { all: false, groups: {} }

/** Old-style viewmodels with their own hands and animations: Spy's cloak watches. */
const OWN_VIEWMODEL = /(^|\/)v_models\//i

/**
 * The class's weapon groups as the player sees them: without Spy's watches,
 * each its own viewmodel with its hand built in, never held in these
 * animations. A group left with nothing (none today: the watches share theirs
 * with the Sharp Dresser) is dropped, and its animations follow All weapons.
 */
export function heldGroups(data: ClassData): WeaponGroup[] {
  return data.groups
    .map((g) => ({ ...g, weapons: g.weapons.filter((w) => !OWN_VIEWMODEL.test(w.model)) }))
    .filter((g) => g.weapons.length > 0)
}

export const keepsHands = (s: ClassHands, groupId: string) => s.groups[groupId] ?? s.all

/** Does the class lose its hands on anything? */
export function hidesAny(s: ClassHands, data: ClassData | null) {
  if (!s.all) return !data || data.groups.some((g) => !keepsHands(s, g.id)) || data.rest.length > 0
  return Object.values(s.groups).some((v) => !v)
}

/** Has the Viewmodel Editor moved this class? */
export const movesClass = (s: ClassSettings | undefined) => !!s && (!isZero(s.all) || Object.values(s.groups).some((p) => !isZero(p)))

export class HandsSession {
  vm: Session
  private rigs = new Map<TfClass, Promise<HandsRig>>()

  private constructor(vm: Session) {
    this.vm = vm
  }

  static async open(lookup: FileLookup) {
    return new HandsSession(await Session.open(lookup))
  }

  /** As the Viewmodel Editor's: tf/custom's mods built on, or the game's own files only. */
  setCustom(on: boolean) {
    this.vm.setCustom(on)
    this.rigs.clear()
  }

  rig(cls: TfClass): Promise<HandsRig> {
    let hit = this.rigs.get(cls)
    if (!hit) {
      hit = (async () => {
        const data = await this.vm.loadClass(cls, 0)
        const rig = await handsRig(this.vm.game, `models/weapons/c_models/c_${armsName(cls)}_arms.mdl`, data.anims)
        if (!rig) throw new Error(`Couldn't read the ${cls}'s arms`)
        return rig
      })()
      hit.catch(() => this.rigs.delete(cls))
      this.rigs.set(cls, hit)
    }
    return hit
  }

  /**
   * The class's _animations.mdl with the hands hidden where its choices
   * say, and moved first as the Viewmodel Editor's settings say when
   * they're given; null if it would be the game's own.
   */
  async patchClass(cls: TfClass, hands: ClassHands, moves?: ClassSettings): Promise<Uint8Array | null> {
    const data = await this.vm.loadClass(cls, 0)
    const keep = new Map<number, boolean>()
    const assign = (seqs: SeqDesc[], v: boolean) => {
      for (const seq of seqs) for (const a of seq.anims) if (!keep.has(a)) keep.set(a, v)
    }
    for (const group of data.groups) assign(group.seqs, keepsHands(hands, group.id))
    assign(data.rest, hands.all)
    const moved = movesClass(moves) ? await this.vm.patchClass(cls, moves!) : null
    if ([...keep.values()].every(Boolean)) return moved
    const rig = await this.rig(cls)
    const base = moved ? parseMdl(moved) : data.anims
    return patchPoses(base, (anim) => (keep.get(anim.index) === false ? (pose) => hideHands(rig, pose) : null))
  }

  /** Every class with something to change, packed into one .vpk for tf/custom, with its name. */
  async generate(
    settings: HandsSettings,
    moves: ViewmodelSettings | null
  ): Promise<{ vpk: Uint8Array; hidden: TfClass[]; moved: TfClass[]; classes: TfClass[]; name: string }> {
    const files: { path: string; data: Uint8Array }[] = []
    const hidden: TfClass[] = []
    const moved: TfClass[] = []
    const classes: TfClass[] = []
    for (const cls of CLASSES) {
      const hands = settings[cls] ?? UNTOUCHED
      const data = await this.patchClass(cls, hands, moves?.[cls])
      if (!data) continue
      files.push({ path: animationsPath(cls), data })
      classes.push(cls)
      if (hidesAny(hands, await this.vm.loadClass(cls, 0))) hidden.push(cls)
      if (movesClass(moves?.[cls])) moved.push(cls)
    }
    return { vpk: packVpk(files, MARKERS.hands, "No Hands"), hidden, moved, classes, name: this.vm.fileName(classes, "modworks_nohands.vpk") }
  }
}
