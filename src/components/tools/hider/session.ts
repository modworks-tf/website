/**
 * The Viewmodel Hider's link to the player's game: competitive viewmodels,
 * made in the browser. Each weapon's whole viewmodel (arms and weapon) is
 * hidden by carrying the root bone of its animations far behind and below
 * the eye, the way Yttrium's Competitive Viewmodels moves every bone of the
 * sequences you tick out of sight. Everything hangs off the root, so the
 * arms and the bone-merged weapon go with it, muzzle flashes and all.
 *
 * Moving only the root keeps blends clean: the game blends positions in
 * straight lines, so a hidden sequence fading into a shown one (an inspect
 * after a hidden idle) slides the viewmodel up into view from below, rather
 * than unfolding bone by bone from a point.
 *
 * Built on the No Hands session (which wraps the Viewmodel Editor's), so the
 * one file can also carry the player's No Hands choices and Viewmodel Editor
 * positions: all three replace the same _animations.mdl, and TF2 loads one.
 */

import type { FileLookup } from "@/lib/source/game"
import { angleMatrix, type Mat34 } from "@/lib/source/math"
import { parseMdl, type SeqDesc } from "@/lib/source/mdl"
import { patchAnimations } from "@/lib/source/patch"
import { CLASSES, type TfClass } from "@/lib/source/tf-items"
import { HandsSession, hidesAny as handsHideAny, UNTOUCHED as HANDS_UNTOUCHED, type ClassHands, type HandsSettings } from "../hands/session"
import { animationsPath, MARKERS, packVpk, type Settings as ViewmodelSettings } from "../viewmodel/session"

export { heldGroups } from "../hands/session"

/**
 * What a weapon shows: its viewmodel, nothing, or nothing except while
 * it's being inspected.
 */
export type Mode = "show" | "hide" | "inspect"

export const MODES: { value: Mode; label: string }[] = [
  { value: "show", label: "Shown" },
  { value: "hide", label: "Hidden" },
  { value: "inspect", label: "Inspect only" },
]

export interface ClassChoice {
  /** For every weapon without its own choice, and the sequences no weapon owns. */
  all: Mode
  /** Weapon groups with their own, by group id. */
  groups: Record<string, Mode>
}

export type HiderSettings = Partial<Record<TfClass, ClassChoice>>

/** A class nobody has touched: every viewmodel shown, as the game draws it. */
export const UNTOUCHED: ClassChoice = { all: "show", groups: {} }

/**
 * Where a hidden viewmodel goes, in its own space (x forward, z up): behind
 * the eye and below it, so even the Huntsman's reach stays out of view at
 * any viewmodel_fov, and a blend into view comes up from below the screen.
 */
export const HIDDEN_ROOT: Mat34 = angleMatrix(0, 0, 0, [-100, 0, -100])

export const modeOf = (s: ClassChoice, groupId: string): Mode => s.groups[groupId] ?? s.all

export const isInspect = (seq: SeqDesc) => /_VM_INSPECT_/i.test(seq.activity)

/** Is the sequence hidden under this mode? */
export const hides = (mode: Mode, seq: SeqDesc) => mode === "hide" || (mode === "inspect" && !isInspect(seq))

/** Does the class hide anything? */
export const hidesAny = (s: ClassChoice) => s.all !== "show" || Object.values(s.groups).some((m) => m !== "show")

export class HiderSession {
  hands: HandsSession

  private constructor(hands: HandsSession) {
    this.hands = hands
  }

  get vm() {
    return this.hands.vm
  }

  static async open(lookup: FileLookup) {
    return new HiderSession(await HandsSession.open(lookup))
  }

  /** As the Viewmodel Editor's: tf/custom's mods built on, or the game's own files only. */
  setCustom(on: boolean) {
    this.hands.setCustom(on)
  }

  /**
   * The class's _animations.mdl with its chosen viewmodels hidden, after the
   * No Hands choices and Viewmodel Editor positions when they're given;
   * null if it would be the game's own.
   */
  async patchClass(cls: TfClass, choice: ClassChoice, hands?: ClassHands, moves?: ViewmodelSettings[TfClass]): Promise<Uint8Array | null> {
    const data = await this.vm.loadClass(cls, 0)
    const hidden = new Map<number, boolean>()
    const assign = (seqs: SeqDesc[], mode: Mode) => {
      for (const seq of seqs) for (const a of seq.anims) if (!hidden.has(a)) hidden.set(a, hides(mode, seq))
    }
    for (const group of data.groups) assign(group.seqs, modeOf(choice, group.id))
    assign(data.rest, choice.all)

    let base: Uint8Array | null = null
    if (hands && handsHideAny(hands, data)) base = await this.hands.patchClass(cls, hands, moves)
    else if (moves) base = await this.vm.patchClass(cls, moves)
    if (![...hidden.values()].some(Boolean)) return base
    return patchAnimations(base ? parseMdl(base) : data.anims, (anim) => (hidden.get(anim.index) ? HIDDEN_ROOT : null))
  }

  /** Every class with something to change, packed into one .vpk for tf/custom, with its name. */
  async generate(
    settings: HiderSettings,
    hands: HandsSettings | null,
    moves: ViewmodelSettings | null
  ): Promise<{ vpk: Uint8Array; hidden: TfClass[]; carried: TfClass[]; name: string }> {
    const files: { path: string; data: Uint8Array }[] = []
    const hidden: TfClass[] = []
    const carried: TfClass[] = []
    for (const cls of CLASSES) {
      const choice = settings[cls] ?? UNTOUCHED
      // A class No Hands was never told about loses its hands there, so it does here too.
      const data = await this.patchClass(cls, choice, hands ? (hands[cls] ?? HANDS_UNTOUCHED) : undefined, moves?.[cls])
      if (!data) continue
      files.push({ path: animationsPath(cls), data })
      if (hidesAny(choice)) hidden.push(cls)
      else carried.push(cls)
    }
    const name = this.vm.fileName([...hidden, ...carried], "modworks_viewmodels_hidden.vpk")
    return { vpk: packVpk(files, MARKERS.hider, "Viewmodel Hider"), hidden, carried, name }
  }
}
