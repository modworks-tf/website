/**
 * Weapon scripts that draw a crosshair on every weapon, as Venom Crosshairs
 * does (github.com/hbivnm/Venom-Crosshairs): each weapon's own script from
 * the player's game, with its "crosshair" and "zoom" sprites pointed at ours.
 * TF2 reads a weapon's script from tf/custom before its own, so with
 * cl_crosshair_file "" every weapon draws ours, casual servers included,
 * where cl_crosshair_file ../replay/thumbnails/… isn't allowed.
 *
 * The scripts come from the player's own game rather than a copy kept here:
 * the game predicts shots with what's in them, so they have to match the
 * version being played.
 */

import { openPackage, type FileLookup } from "@/lib/source/game"
import { iceDecrypt, TF_WEAPON_SCRIPT_KEY } from "@/lib/source/ice"
import { applySplices, blockLines, bytesToText, insertBefore, KvText, setValues, textToBytes, type Splice } from "@/lib/source/kv-edit"

export interface WeaponScript {
  /** Its file name in scripts/: "tf_weapon_rocketlauncher.txt". */
  name: string
  /** The script as the game ships it, decrypted. */
  text: string
}

/** Every tf_weapon_ script in the game's tf2_misc package, decrypted. */
export async function readWeaponScripts(lookup: FileLookup): Promise<WeaponScript[]> {
  const misc = await openPackage(lookup, "tf2_misc")
  const byName = new Map<string, string>()
  for (const path of misc.list("scripts/tf_weapon_")) {
    const match = path.match(/^scripts\/(tf_weapon_[^/]+)\.(ctx|txt)$/)
    if (!match) continue
    const [, base, ext] = match
    // A plain .txt wins over the encrypted .ctx, as in the game.
    if (ext === "ctx" && byName.has(base)) continue
    const bytes = await misc.read(path)
    if (!bytes) continue
    byName.set(base, bytesToText(ext === "ctx" ? iceDecrypt(bytes, TF_WEAPON_SCRIPT_KEY) : bytes))
  }
  if (!byName.size) throw new Error("Couldn't find the weapon scripts in tf2_misc_dir.vpk")
  return [...byName].sort(([a], [b]) => a.localeCompare(b)).map(([base, text]) => ({ name: `${base}.txt`, text }))
}

/**
 * A script with its "crosshair" and "zoom" sprites set to the whole of our
 * texture, `material` (a path under materials/, without the extension). Zoom
 * is the one drawn when the field of view is under 90, scoped in among
 * other times. Returns null for a script with no TextureData to change.
 */
export function pointAtCrosshair(script: string, material: string, w: number, h: number): Uint8Array | null {
  const kv = new KvText(script)
  // Under the root, whatever it's called: the shotguns' is "fWeaponData".
  const textures = kv.roots().flatMap((root) => kv.blocks(root, "TextureData"))[0]
  if (!textures) return null
  const values: [string, string][] = [
    ["file", material],
    ["x", "0"],
    ["y", "0"],
    ["width", String(w)],
    ["height", String(h)],
  ]
  const splices: Splice[] = []
  const missing: string[] = []
  for (const sprite of ["crosshair", "zoom"]) {
    const found = kv.blocks(textures, sprite)
    if (!found.length) missing.push(sprite)
    for (const block of found) splices.push(...setValues(kv, block, values))
  }
  if (missing.length) splices.push(insertBefore(kv, textures, missing.flatMap((sprite) => blockLines(sprite, values))))
  return textToBytes(applySplices(script, splices))
}
