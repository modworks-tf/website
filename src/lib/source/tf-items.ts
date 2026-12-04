/**
 * TF2's weapons, read from the player's own items_game.txt, and which of a
 * class's viewmodel sequences each one plays: the same lookup the game does
 * in CTFWeaponBase::TranslateViewmodelHandActivityInternal (the item's
 * animation_replacement first, then its role's row in the activity table)
 * and GetInspectActivity (inspects follow the loadout slot).
 */

import { kvBlock, kvString, parseKeyValues, type KeyValues } from "./keyvalues"
import type { Mdl, SeqDesc } from "./mdl"
import { VIEWMODEL_ACTS, WEAPON_ENT_FOR_CLASS, WEAPON_ROLES } from "./tf-acts"
import type { Vec3 } from "./math"

export const CLASSES = ["scout", "soldier", "pyro", "demoman", "heavy", "engineer", "medic", "sniper", "spy"] as const
export type TfClass = (typeof CLASSES)[number]

/** The class's arms and animation models go by a shorter name for Demoman. */
export const armsName = (cls: TfClass) => (cls === "demoman" ? "demo" : cls)

const WEAPON_SLOTS = new Set(["primary", "secondary", "melee", "pda", "pda2", "building"])
const INSPECT_SLOTS: Record<string, string> = { primary: "PRIMARY", secondary: "SECONDARY", melee: "MELEE", building: "BUILDING" }

export interface TfWeapon {
  defindex: number
  name: string
  itemClass: string
  /** Its loadout slot for this class. */
  slot: string
  model: string
  /** anim_slot from the schema, or "" when it has none. */
  animSlot: string
  /** animation_replacement: activity → activity, upper case, without ACT_. */
  overrides: Map<string, string>
  /** min_viewmodel_offset, used with tf_use_min_viewmodels. */
  minOffset: Vec3 | null
  /** A stock weapon, which the game hands out by default. */
  stock: boolean
}

/** Merges b into a, b winning, blocks merged rather than replaced. */
function merge(a: KeyValues, b: KeyValues) {
  for (const [k, v] of Object.entries(b)) {
    const cur = a[k]
    if (typeof v === "object") {
      const into: KeyValues = typeof cur === "object" ? cur : {}
      merge(into, v)
      a[k] = into
    } else a[k] = v
  }
  return a
}

function resolvePrefabs(item: KeyValues, prefabs: KeyValues, depth = 0): KeyValues {
  const names = (kvString(item, "prefab") ?? "").split(/\s+/).filter(Boolean)
  const out: KeyValues = {}
  if (depth < 16) {
    for (const name of names) {
      const prefab = kvBlock(prefabs, name)
      if (prefab) merge(out, resolvePrefabs(prefab, prefabs, depth + 1))
    }
  }
  return merge(out, item)
}

const vec = (text: string | undefined): Vec3 | null => {
  if (!text) return null
  const parts = text.trim().split(/\s+/).map(Number)
  return parts.length === 3 && parts.every(Number.isFinite) ? (parts as Vec3) : null
}

export interface WeaponSchema {
  /** Weapons each class can use, stock ones first. */
  byClass: Record<TfClass, TfWeapon[]>
}

/**
 * Reads the schema. `localize` turns "#TF_Weapon_Scattergun" into a name,
 * or returns null if it can't.
 */
export function readSchema(itemsGame: string, localize: (token: string) => string | null): WeaponSchema {
  const root = parseKeyValues(itemsGame)
  const game = kvBlock(root, "items_game") ?? {}
  const prefabs = kvBlock(game, "prefabs") ?? {}
  const items = kvBlock(game, "items") ?? {}
  const byClass = Object.fromEntries(CLASSES.map((c) => [c, [] as TfWeapon[]])) as Record<TfClass, TfWeapon[]>

  for (const [id, raw] of Object.entries(items)) {
    if (typeof raw !== "object" || id === "default") continue
    const item = resolvePrefabs(raw, prefabs)
    const itemClass = kvString(item, "item_class") ?? ""
    if (!itemClass.startsWith("tf_weapon") && itemClass !== "saxxy") continue
    const classes = kvBlock(item, "used_by_classes")
    if (!classes) continue
    const token = kvString(item, "item_name") ?? ""
    const name = (token.startsWith("#") ? localize(token) : token) || kvString(item, "name") || `Item ${id}`
    const visuals = merge(merge({}, kvBlock(item, "visuals") ?? {}), kvBlock(item, "visuals_red") ?? {})
    const overrides = new Map<string, string>()
    for (const [from, to] of Object.entries(kvBlock(visuals, "animation_replacement") ?? {})) {
      if (typeof to === "string") overrides.set(stripAct(from), stripAct(to))
    }
    const attrs = kvBlock(item, "attributes")
    const minOffset =
      vec(kvString(kvBlock(attrs, "min_viewmodel_offset"), "value")) ?? vec(kvString(kvBlock(item, "static_attrs"), "min_viewmodel_offset"))
    const perClassSlot = kvBlock(item, "item_slot_per_class")
    const perClassModel = kvBlock(item, "model_player_per_class")

    for (const cls of CLASSES) {
      if (!(cls in classes)) continue
      // used_by_classes may name the class's slot itself: "soldier" "secondary".
      const usedAs = (kvString(classes, cls) ?? "").toLowerCase()
      const slot = (WEAPON_SLOTS.has(usedAs) ? usedAs : kvString(perClassSlot, cls) ?? kvString(item, "item_slot") ?? "").toLowerCase()
      if (!WEAPON_SLOTS.has(slot)) continue
      let model = kvString(perClassModel, cls) ?? kvString(item, "model_player") ?? ""
      const basename = kvString(perClassModel, "basename")
      if (!model && basename) model = basename.replace("%s", cls)
      byClass[cls].push({
        defindex: Number(id),
        name,
        itemClass,
        slot,
        model: model.replace(/\\/g, "/").toLowerCase(),
        animSlot: (kvString(item, "anim_slot") ?? "").toUpperCase(),
        overrides,
        minOffset,
        stock: kvString(item, "baseitem") === "1",
      })
    }
  }
  for (const cls of CLASSES) byClass[cls].sort((a, b) => Number(b.stock) - Number(a.stock) || a.defindex - b.defindex)
  return { byClass }
}

const stripAct = (act: string) => act.toUpperCase().replace(/^ACT_/, "")

/** The script a weapon's entity reads, which says its WeaponType. */
export const weaponScript = (itemClass: string, cls: TfClass) => WEAPON_ENT_FOR_CLASS[itemClass]?.[cls] ?? itemClass

/**
 * Weapons whose code swaps the generic activities for *_SPECIAL ones before
 * the table: the Sandman and Wrap Assassin while they hold a ball
 * (CTFBat_Wood::SendWeaponAnim), and Demoman's swords
 * (CTFDecapitationMeleeWeaponBase::TranslateViewmodelHandActivityInternal).
 */
function specialActs(weapon: TfWeapon, cls: TfClass): "also" | "only" | null {
  if (cls === "scout" && (weapon.itemClass === "tf_weapon_bat_wood" || weapon.itemClass === "tf_weapon_bat_giftwrap")) return "also"
  if (cls === "demoman" && (weapon.itemClass === "tf_weapon_sword" || weapon.itemClass === "tf_weapon_katana") && weapon.animSlot !== "MELEE_ALLCLASS")
    return "only"
  return null
}

/**
 * The activities a weapon can ask the arms model for: its role's rows of
 * the table, put through its overrides, and its inspect. `scriptType` is
 * WeaponType from its script ("primary", "item1", …).
 */
export function weaponActivities(weapon: TfWeapon, cls: TfClass, scriptType: string): WeaponActs {
  // An unknown type is primary, as CTFWeaponInfo starts out. Pistols are
  // always secondary (CTFPistol::GetViewModelWeaponRole).
  let role = WEAPON_ROLES.indexOf(scriptType.toUpperCase())
  if (role < 0) role = 0
  if (weapon.itemClass.startsWith("tf_weapon_pistol") || weapon.itemClass === "tf_weapon_handgun_scout_secondary") role = 1
  if (weapon.animSlot && weapon.animSlot !== "FORCE_NOT_USED") {
    const slot = WEAPON_ROLES.indexOf(weapon.animSlot)
    if (slot >= 0) role = slot
  }
  const roleName = WEAPON_ROLES[role]
  const acts = new Set<string>()
  const translate = (base: string) => {
    const override = weapon.overrides.get(base)
    if (override) return override
    const row = VIEWMODEL_ACTS[roleName]?.find(([b]) => b === base)
    return row ? row[1] : base
  }
  // The generic activities weapons ask for; a role with no rows of its own
  // (a sapper's) plays them as they are.
  const generic = VIEWMODEL_ACTS.PRIMARY.map(([base]) => base)
  const special = specialActs(weapon, cls)
  for (const base of generic) {
    if (special !== "only") acts.add(translate(base))
    if (special) acts.add(translate(`${base}_SPECIAL`))
  }
  // Activities only an override reaches.
  for (const [from, to] of weapon.overrides) if (!from.includes("_VM_INSPECT_")) acts.add(to)
  const inspect = INSPECT_SLOTS[weapon.slot]
  if (inspect) for (const stage of ["START", "IDLE", "END"]) acts.add(translate(`${inspect}_VM_INSPECT_${stage}`))
  const held = (base: string) => translate(special === "only" ? `${base}_SPECIAL` : base)
  return { weapon, acts, draw: held("VM_DRAW"), idle: held("VM_IDLE") }
}

export interface WeaponGroup {
  /** A stable key for settings: its first weapon's item number. */
  id: string
  /** Stock weapons first. */
  weapons: TfWeapon[]
  /** The sequences this group's setting moves. */
  seqs: SeqDesc[]
  /** The sequence it's drawn with, shown in the preview. */
  idle: SeqDesc | null
}

export interface WeaponActs {
  weapon: TfWeapon
  acts: Set<string>
  /** The activities it's drawn and held with. */
  draw: string
  idle: string
}

/**
 * Splits a class's sequences among its weapons. Weapons drawn with the same
 * sequence share a group. A position lives in the sequences themselves, so
 * a sequence two groups play (a shared inspect) can only follow one: the
 * group that plays it with the most weapons. A sequence no activity reaches
 * (the knife's backstab, which the knife asks for by name) joins the group
 * with most sequences sharing its first word; what's left (spells, the
 * grappling hook, PASS Time) is in `rest`.
 */
export function groupWeapons(anims: Mdl, weapons: WeaponActs[]): { groups: WeaponGroup[]; rest: SeqDesc[] } {
  const playable = anims.seqs.filter((s) => s.activity && !isDelta(anims, s))
  const actOf = (s: SeqDesc) => stripAct(s.activity)
  const byKey = new Map<string, { group: WeaponGroup; uses: Map<SeqDesc, number> }>()
  for (const { weapon, acts, draw, idle } of weapons) {
    const seqs = playable.filter((s) => acts.has(actOf(s)))
    if (!seqs.length) continue
    const drawn = seqs.filter((s) => actOf(s) === draw)
    const key = (drawn.length ? drawn : seqs.slice(0, 1)).map((s) => s.label).sort().join(",")
    if (!byKey.has(key)) {
      byKey.set(key, { group: { id: "", weapons: [], seqs: [], idle: seqs.find((s) => actOf(s) === idle) ?? drawn[0] ?? null }, uses: new Map() })
    }
    const entry = byKey.get(key)!
    entry.group.weapons.push(weapon)
    for (const seq of seqs) entry.uses.set(seq, (entry.uses.get(seq) ?? 0) + 1)
  }
  const entries = [...byKey.values()]
  const order = (g: WeaponGroup) => SLOT_ORDER.indexOf(g.weapons[0].slot)
  for (const seq of playable) {
    let best: (typeof entries)[number] | null = null
    for (const e of entries) {
      const n = e.uses.get(seq) ?? 0
      if (!n) continue
      const bn = best?.uses.get(seq) ?? 0
      if (!best || n > bn || (n === bn && order(e.group) < order(best.group))) best = e
    }
    if (best) best.group.seqs.push(seq)
  }
  const groups = entries.map((e) => e.group)
  const claimed = new Set(groups.flatMap((g) => g.seqs))
  const first = (label: string) => label.toLowerCase().split("_")[0]
  const rest: SeqDesc[] = []
  for (const seq of playable) {
    if (claimed.has(seq)) continue
    const word = first(seq.label)
    let best: WeaponGroup | null = null
    let bestCount = 0
    for (const g of groups) {
      const count = g.seqs.filter((s) => first(s.label) === word).length
      if (count > bestCount) {
        best = g
        bestCount = count
      }
    }
    if (best) best.seqs.push(seq)
    else rest.push(seq)
  }
  for (const g of groups) {
    g.weapons.sort((a, b) => Number(b.stock) - Number(a.stock) || a.defindex - b.defindex)
    g.seqs.sort((a, b) => a.index - b.index)
    g.id = String(g.weapons[0].defindex)
  }
  groups.sort((a, b) => order(a) - order(b) || a.weapons[0].defindex - b.weapons[0].defindex)
  return { groups, rest }
}

const SLOT_ORDER = ["primary", "secondary", "melee", "pda", "pda2", "building", "action"]

function isDelta(mdl: Mdl, seq: SeqDesc) {
  return seq.anims.some((a) => (mdl.anims[a]?.flags ?? 0) & 0x0004)
}
