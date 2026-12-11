/**
 * The Viewmodel Editor's link to the player's game: their TF2 files, what
 * each class's weapons play, and turning settings into a .vpk.
 */

import { GameFiles, type CustomMod, type FileLookup } from "@/lib/source/game"
import { iceDecrypt, TF_WEAPON_SCRIPT_KEY } from "@/lib/source/ice"
import { decodeText, kvBlock, kvString, parseKeyValues } from "@/lib/source/keyvalues"
import { angleMatrix, concat, identity, type Mat34, type Vec3 } from "@/lib/source/math"
import { parseMdl, type AnimDesc, type Mdl, type SeqDesc } from "@/lib/source/mdl"
import { patchAnimations } from "@/lib/source/patch"
import { armsName, groupWeapons, readSchema, weaponActivities, weaponScript, CLASSES, type TfClass, type WeaponGroup, type WeaponSchema } from "@/lib/source/tf-items"
import { armsBones, heldPart, loadModel, mergedBones, sequencePose, skin, viewPlacement, type LoadedModel } from "@/lib/source/viewmodel"
import { writeVpk } from "@/lib/source/vpk"

/** Where a viewmodel moves: along the view (forward, right, up) and turned (degrees). */
export interface Placement {
  x: number
  y: number
  z: number
  pitch: number
  yaw: number
  roll: number
}

export const ZERO: Placement = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 }

export interface ClassSettings {
  /** For every weapon without its own. */
  all: Placement
  /** Weapon groups with their own, by group id. */
  groups: Record<string, Placement>
}

export type Settings = Partial<Record<TfClass, ClassSettings>>

/** Where a class's animations live; what the editor rewrites. */
export const animationsPath = (cls: TfClass) => `models/weapons/c_models/c_${armsName(cls)}_animations.mdl`

/**
 * Put in every .vpk the Viewmodel Editor, No Hands and the Viewmodel Hider
 * make, so they know theirs in tf/custom. None of them builds on those:
 * each file is made again from its tool's settings, and the tools carry
 * each other's settings instead, so building on one would do its changes
 * twice (and the editor would be moving weapons the Hider has hidden).
 */
export const MARKERS = {
  editor: "modworks/viewmodel_editor.txt",
  hands: "modworks/no_hands.txt",
  hider: "modworks/viewmodel_hider.txt",
} as const
/** Their files from before the markers, by the names they download as. */
const OWN_NAME = /^!*modworks_(viewmodels|viewmodels_hidden|nohands)( ?\(\d+\))?\.vpk$/i
const isOurs = (mod: CustomMod) => Object.values(MARKERS).some((m) => mod.has(m)) || OWN_NAME.test(mod.name)

/** A tool's .vpk: its files and its marker. */
export function packVpk(files: { path: string; data: Uint8Array }[], marker: string, tool: string) {
  return writeVpk([...files, { path: marker, data: new TextEncoder().encode(`Made with the modworks.tf ${tool}.\n`) }])
}

export const isZero = (p: Placement) => Object.values(p).every((v) => Math.abs(v) < 1e-6)

/**
 * The model-space transform for a placement. Forward, right and up are the
 * view's axes (the model's x, -y and z); turns are about the eye, which is
 * where the model's origin sits. Up and right turns are positive.
 */
export function placementMatrix(p: Placement): Mat34 {
  return angleMatrix(-p.pitch, -p.yaw, p.roll, [p.x, -p.y, p.z])
}

export interface ClassData {
  cls: TfClass
  arms: LoadedModel
  anims: Mdl
  groups: WeaponGroup[]
  /** Sequences no weapon group owns (spells, the grappling hook): they follow "all weapons". */
  rest: SeqDesc[]
}

export class Session {
  game: GameFiles
  schema: WeaponSchema
  private scriptTypes = new Map<string, Promise<string>>()
  private classes = new Map<string, Promise<ClassData>>()
  private weapons = new Map<string, Promise<LoadedModel | null>>()
  /**
   * Classes whose animations a mod in tf/custom splits across files of
   * their own (an _animations.mdl that only $includemodel's one per
   * weapon): those can't be rewritten, so the class is built on the game's
   * own animations instead, and the file made replaces the mod's.
   */
  private split = new Map<TfClass, CustomMod>()

  private constructor(game: GameFiles, schema: WeaponSchema) {
    this.game = game
    this.schema = schema
  }

  private async findSplit() {
    await Promise.all(
      CLASSES.map(async (cls) => {
        const mod = this.game.provider(animationsPath(cls))
        const bytes = mod && (await mod.read(animationsPath(cls)))
        if (mod && bytes && includedModels(bytes) > 0) this.split.set(cls, mod)
      })
    )
  }

  static async open(lookup: FileLookup) {
    const game = await GameFiles.open(lookup, { custom: (mod) => !isOurs(mod) })
    const itemsGame = (await game.readLoose("scripts/items/items_game.txt")) ?? (await game.read("scripts/items/items_game.txt"))
    if (!itemsGame) throw new Error("Couldn't find scripts/items/items_game.txt")
    const english = (await game.readLoose("resource/tf_english.txt")) ?? (await game.read("resource/tf_english.txt"))
    const tokens = english ? kvBlock(kvBlock(parseKeyValues(decodeText(english), { escapes: true }), "lang"), "tokens") : undefined
    const schema = readSchema(decodeText(itemsGame), (token) => kvString(tokens, token.slice(1)) ?? null)
    const session = new Session(game, schema)
    await session.findSplit()
    return session
  }

  /**
   * Whether weapons, textures and above all animations come from the mods
   * in tf/custom first, as in game, or from the game's own files only.
   * Changing it starts every class and weapon afresh.
   */
  setCustom(on: boolean) {
    this.game.setCustom(on)
    this.classes.clear()
    this.weapons.clear()
    this.scriptTypes.clear()
  }

  /** The mod in tf/custom whose animations a class is built on, or null for the game's own. */
  animationsFrom(cls: TfClass): CustomMod | null {
    return this.split.has(cls) ? null : this.game.from(animationsPath(cls))
  }

  /** The mod in tf/custom whose animations for the class are split across files, so can't be built on; null if none. */
  splitFrom(cls: TfClass): CustomMod | null {
    return this.game.from(animationsPath(cls)) && (this.split.get(cls) ?? null)
  }

  /** Every mod in tf/custom with any of these classes' animations, used or not. */
  animationMods(classes: TfClass[]): CustomMod[] {
    return [...new Set(classes.flatMap((cls) => this.game.providers(animationsPath(cls))))]
  }

  /**
   * The name for a .vpk moving these classes: one that sorts before every
   * mod in tf/custom with their animations, so the game reads it first
   * (it reads tf/custom by name). Prefixed with "!" as many times as that
   * takes; plain when no mod is in the way.
   */
  fileName(classes: TfClass[], plain = "modworks_viewmodels.vpk") {
    const rivals = this.animationMods(classes).map((mod) => mod.name.toLowerCase())
    let name = plain
    while (rivals.some((rival) => rival <= name)) name = `!${name}`
    return name
  }

  /** WeaponType from a weapon's script, which TF2 keeps ICE-encrypted. */
  private scriptType(script: string) {
    let hit = this.scriptTypes.get(script)
    if (!hit) {
      hit = (async () => {
        const encrypted = await this.game.read(`scripts/${script}.ctx`)
        const plain = encrypted ? null : await this.game.read(`scripts/${script}.txt`)
        const bytes = encrypted ? iceDecrypt(encrypted, TF_WEAPON_SCRIPT_KEY) : plain
        if (!bytes) return ""
        const top = Object.values(parseKeyValues(decodeText(bytes)))[0]
        return typeof top === "object" ? (kvString(top, "weapontype") ?? "") : ""
      })()
      this.scriptTypes.set(script, hit)
    }
    return hit
  }

  loadClass(cls: TfClass, team: 0 | 1): Promise<ClassData> {
    const key = `${cls}:${team}`
    let hit = this.classes.get(key)
    if (!hit) {
      hit = (async () => {
        const name = armsName(cls)
        const [arms, animBytes] = await Promise.all([
          loadModel(this.game, `models/weapons/c_models/c_${name}_arms.mdl`, team),
          this.split.has(cls) ? this.game.readGame(animationsPath(cls)) : this.game.read(animationsPath(cls)),
        ])
        if (!arms || !animBytes) throw new Error(`Couldn't find the ${cls}'s viewmodel`)
        const anims = parseMdl(animBytes)
        const acts = await Promise.all(
          this.schema.byClass[cls].map(async (w) => weaponActivities(w, cls, await this.scriptType(weaponScript(w.itemClass, cls))))
        )
        const { groups, rest } = groupWeapons(anims, acts)
        return { cls, arms, anims, groups, rest }
      })()
      hit.catch(() => this.classes.delete(key))
      this.classes.set(key, hit)
    }
    return hit
  }

  loadWeapon(path: string, team: 0 | 1): Promise<LoadedModel | null> {
    const key = `${path}:${team}`
    let hit = this.weapons.get(key)
    if (!hit) {
      hit = loadModel(this.game, path, team).catch(() => null)
      this.weapons.set(key, hit)
    }
    return hit
  }

  /**
   * `base` with its Right changed so the group's weapon sits in the middle
   * of the screen when idle: the part of it you see balanced either side of
   * the crosshair. It's measured on screen (the weapon drawn small, its
   * pixels averaged), after the placement's turns and the perspective, so a
   * turned or tilted weapon, or a launcher on the shoulder that runs off the
   * edge, centres as it looks. `hfov` and `aspect` are the preview's;
   * `minOffset` is tf_use_min_viewmodels' offset, when that's being shown.
   * Null if the group has nothing to measure.
   */
  async centered(
    cls: TfClass,
    group: WeaponGroup,
    base: Placement,
    hfov: number,
    aspect: number,
    minOffset: Vec3 | null = null
  ): Promise<Placement | null> {
    const data = await this.loadClass(cls, 0)
    if (!group.idle) return null
    const path = group.weapons.find((w) => w.model)?.model
    const weapon = path ? await this.loadWeapon(path, 0) : null
    const pose = sequencePose(data.anims, group.idle, 0)
    // A gun is aimed: its barrel turned to point straight ahead, levelled,
    // and its muzzle put on the line under the crosshair.
    const gun = ["primary", "secondary"].includes(group.weapons[0]?.slot ?? "")
    if (weapon && gun) {
      const aimed = aimGun(data, weapon, pose, base, minOffset)
      if (aimed) return aimed
    }
    const bones = armsBones(data.arms.mdl, data.anims, pose, placementMatrix(base))
    // A weapon with no model of its own (fists) is measured by the arms.
    const model = weapon ? heldPart(weapon, data.arms.mdl) : data.arms
    const modelBones = weapon ? mergedBones(weapon.mdl, data.arms.mdl, bones) : bones
    const positions = new Float32Array(model.geo.positions.length)
    skin(model, modelBones, viewPlacement(minOffset, false), positions, new Float32Array(model.geo.normals.length))
    const triangles = model.geo.parts.filter((p) => !model.materials[p.material]?.hidden).map((p) => p.indices)

    // Moving Right by d moves every point's y (the view's left) by -d.
    const W = 192
    const H = Math.max(1, Math.round(W / aspect))
    const edgeX = Math.tan((hfov * Math.PI) / 360)
    const edgeY = edgeX / aspect
    const mask = new Uint8Array(W * H)
    const n = positions.length / 3
    const sx = new Float32Array(n)
    const sy = new Float32Array(n)
    /** Where the weapon's visible pixels average out, -1 (left edge) to 1, or null if none show. */
    const balance = (d: number): number | null => {
      mask.fill(0)
      for (let v = 0; v < n; v++) {
        const x = positions[v * 3]
        sx[v] = x > 1 ? (((d - positions[v * 3 + 1]) / x / edgeX + 1) / 2) * W : NaN
        sy[v] = x > 1 ? ((1 - positions[v * 3 + 2] / x / edgeY) / 2) * H : NaN
      }
      for (const indices of triangles) fill(indices, sx, sy, mask, W, H)
      let sum = 0
      let count = 0
      for (let i = 0; i < mask.length; i++) {
        if (mask[i]) {
          sum += i % W
          count++
        }
      }
      return count ? ((sum / count + 0.5) / W) * 2 - 1 : null
    }
    // Halve the range until it balances; off screen counts as fully to that side.
    let lo = -60
    let hi = 60
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2
      let b = balance(mid)
      if (b === null) {
        let mean = 0
        for (let v = 0; v < n; v++) if (!Number.isNaN(sx[v])) mean += sx[v] - W / 2
        b = mean
      }
      if (b < 0) lo = mid
      else hi = mid
    }
    const right = base.y + (lo + hi) / 2
    return { ...base, y: Math.round(right * 10) / 10 }
  }

  /**
   * The class's _animations.mdl, moved as its settings say, or null if
   * nothing moves. Built on the one the game would use: a mod's in
   * tf/custom, when that's on and one has it, so the mod's animations
   * stay and the moves go on top.
   */
  async patchClass(cls: TfClass, settings: ClassSettings): Promise<Uint8Array | null> {
    const data = await this.loadClass(cls, 0)
    const byAnim = new Map<number, Placement>()
    const assign = (seqs: SeqDesc[], p: Placement) => {
      for (const seq of seqs) for (const a of seq.anims) if (!byAnim.has(a)) byAnim.set(a, p)
    }
    for (const group of data.groups) assign(group.seqs, settings.groups[group.id] ?? settings.all)
    assign(data.rest, settings.all)
    if ([...byAnim.values()].every(isZero)) return null
    const matrices = new Map<Placement, Mat34>()
    return patchAnimations(data.anims, (anim: AnimDesc) => {
      const p = byAnim.get(anim.index)
      if (!p || isZero(p)) return null
      if (!matrices.has(p)) matrices.set(p, placementMatrix(p))
      return matrices.get(p)!
    })
  }

  /** Every changed class, packed into one .vpk for tf/custom, with its name. */
  async generate(settings: Settings): Promise<{ vpk: Uint8Array; classes: TfClass[]; name: string }> {
    const files: { path: string; data: Uint8Array }[] = []
    const classes: TfClass[] = []
    for (const cls of CLASSES) {
      const s = settings[cls]
      if (!s) continue
      const data = await this.patchClass(cls, s)
      if (!data) continue
      files.push({ path: animationsPath(cls), data })
      classes.push(cls)
    }
    return { vpk: packVpk(files, MARKERS.editor, "Viewmodel Editor"), classes, name: this.fileName(classes) }
  }
}

/**
 * Centres a gun the way hand-made centred viewmodels do: Yaw turns the
 * barrel to point straight ahead, Roll levels it, and Right puts the muzzle
 * on the line under the crosshair. Pitch, Up and Forward stay as they are.
 *
 * The barrel's direction comes from the muzzle attachment's frame: the one
 * of its axes that lines up best with the line from the weapon's grip to
 * its muzzle (most guns' muzzles point down their x axis; Demoman's
 * launchers' point down another). Null for a weapon with no muzzle, or one
 * whose numbers come out wild; those are centred by what's on screen.
 */
function aimGun(
  data: ClassData,
  weapon: LoadedModel,
  pose: ReturnType<typeof sequencePose>,
  base: Placement,
  minOffset: Vec3 | null
): Placement | null {
  const muzzle =
    weapon.mdl.attachments.find((a) => a.name.toLowerCase() === "muzzle") ?? weapon.mdl.attachments.find((a) => /muzzle/i.test(a.name))
  if (!muzzle) return null

  // Everything measured once at the stock place; a placement then moves it rigidly.
  const bones = mergedBones(weapon.mdl, data.arms.mdl, armsBones(data.arms.mdl, data.anims, pose, null))
  const frame = concat(bones[muzzle.bone] ?? identity(), muzzle.local)
  const tip: Vec3 = [frame[3], frame[7], frame[11]]
  const gripIndex = Math.max(0, weapon.mdl.bones.findIndex((b) => /weapon_bone/i.test(b.name)))
  const grip = bones[gripIndex] ?? identity()
  const reach = unit([tip[0] - grip[3], tip[1] - grip[7], tip[2] - grip[11]])

  // The frame's axes, both ways round; the barrel is the one nearest the reach.
  const axes: Vec3[] = [0, 1, 2].map((k) => unit([frame[k], frame[4 + k], frame[8 + k]]))
  let best = -1
  let barrel: Vec3 = reach
  let side: Vec3 | null = null
  for (let k = 0; k < 3; k++) {
    for (const sign of [1, -1]) {
      const a: Vec3 = [axes[k][0] * sign, axes[k][1] * sign, axes[k][2] * sign]
      const d = dot(a, reach)
      if (d > best) {
        best = d
        barrel = a
        // Of the other two, the one nearer flat is what levelling lays flat.
        const others = [0, 1, 2].filter((j) => j !== k).map((j) => axes[j])
        side = Math.abs(others[0][2]) < Math.abs(others[1][2]) ? others[0] : others[1]
      }
    }
  }
  if (best < Math.cos((40 * Math.PI) / 180)) {
    barrel = reach
    side = null
  }

  const rotate = (p: Placement, v: Vec3): Vec3 => {
    const m = placementMatrix({ ...p, x: 0, y: 0, z: 0 })
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]]
  }
  const p: Placement = { ...base }
  for (let k = 0; k < 30; k++) {
    // The barrel's heading: left of straight ahead is positive.
    const d = rotate(p, barrel)
    p.yaw += (Math.atan2(d[1], d[0]) * 180) / Math.PI
    if (side) {
      const s = side
      const tilt = (q: Placement) => rotate(q, s)[2]
      const f = tilt(p)
      const slope = (tilt({ ...p, roll: p.roll + 0.5 }) - f) / 0.5
      if (Math.abs(slope) > 1e-6) p.roll -= Math.max(-10, Math.min(10, f / slope))
    }
  }
  // A big turn means the frame doesn't describe the barrel; leave it to the screen.
  if (!Number.isFinite(p.yaw) || Math.abs(p.yaw - base.yaw) > 30) return null
  // Levelling more than a little means the frame isn't square to the gun.
  if (!Number.isFinite(p.roll) || Math.abs(p.roll - base.roll) > 10) p.roll = base.roll
  p.yaw = Math.round(p.yaw * 10) / 10
  p.roll = Math.round(p.roll * 10) / 10

  // Right last: where the muzzle sits across the view once turned.
  const m = placementMatrix({ ...p, y: 0 })
  const left = m[4] * tip[0] + m[5] * tip[1] + m[6] * tip[2] + m[7] - (minOffset ? minOffset[1] : 0)
  p.y = Math.round(left * 10) / 10
  return p
}

/** How many models an .mdl pulls in with $includemodel (studiohdr_t's numincludemodels). */
function includedModels(mdl: Uint8Array) {
  return mdl.length >= 344 ? new DataView(mdl.buffer, mdl.byteOffset, mdl.byteLength).getInt32(336, true) : 0
}

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (v: readonly number[]): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

/** Marks the pixels a list of triangles covers. */
function fill(indices: Uint32Array, sx: Float32Array, sy: Float32Array, mask: Uint8Array, W: number, H: number) {
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2]
    const ax = sx[a], ay = sy[a], bx = sx[b], by = sy[b], cx = sx[c], cy = sy[c]
    if (Number.isNaN(ax) || Number.isNaN(bx) || Number.isNaN(cx)) continue
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)))
    const maxY = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)))
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5
      let left = Infinity
      let right = -Infinity
      for (let e = 0; e < 3; e++) {
        const x0 = e === 0 ? ax : e === 1 ? bx : cx
        const y0 = e === 0 ? ay : e === 1 ? by : cy
        const x1 = e === 0 ? bx : e === 1 ? cx : ax
        const y1 = e === 0 ? by : e === 1 ? cy : ay
        if ((py < y0 && py < y1) || (py > y0 && py > y1) || y0 === y1) continue
        const xc = x0 + ((py - y0) / (y1 - y0)) * (x1 - x0)
        if (xc < left) left = xc
        if (xc > right) right = xc
      }
      if (left > right) continue
      const from = Math.max(0, Math.round(left))
      const to = Math.min(W - 1, Math.round(right) - 1)
      for (let x = from; x <= to; x++) mask[y * W + x] = 1
    }
  }
}
