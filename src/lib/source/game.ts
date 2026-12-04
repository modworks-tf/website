/**
 * The player's TF2 install, read where it sits: the tf folder's packages
 * (tf2_misc for models and scripts, tf2_textures for textures) and the few
 * loose files we need. Works from the files of a picked folder (an
 * <input webkitdirectory>: Chrome's folder picker refuses anything under
 * Program Files, where Steam puts TF2) or, in tests, anything that can hand
 * over a Blob by path.
 */

import { Vpk, type ByteSource } from "./vpk"

/** Finds a file in the tf folder by its path there ("tf2_misc_dir.vpk"). */
export type FileLookup = (path: string) => Promise<ByteSource | null>

export class GameFiles {
  private misc: Vpk
  private textures: Vpk
  private loose: FileLookup
  private cache = new Map<string, Promise<Uint8Array | null>>()

  private constructor(misc: Vpk, textures: Vpk, loose: FileLookup) {
    this.misc = misc
    this.textures = textures
    this.loose = loose
  }

  static async open(lookup: FileLookup) {
    const [misc, textures] = await Promise.all([openPackage(lookup, "tf2_misc"), openPackage(lookup, "tf2_textures")])
    return new GameFiles(misc, textures, lookup)
  }

  /** A file from the game's packages, models and scripts first, then textures. */
  read(path: string): Promise<Uint8Array | null> {
    const key = path.toLowerCase().replace(/\\/g, "/")
    let hit = this.cache.get(key)
    if (!hit) {
      hit = (async () => (await this.misc.read(key)) ?? (await this.textures.read(key)))()
      this.cache.set(key, hit)
    }
    return hit
  }

  /** A loose file in the tf folder (scripts/items/items_game.txt). */
  async readLoose(path: string): Promise<Uint8Array | null> {
    const file = await this.loose(path)
    if (!file) return null
    return new Uint8Array(await file.slice(0, file.size).arrayBuffer())
  }
}

/** One of the game's packages by name ("tf2_misc"): its _dir.vpk and numbered archives. */
export async function openPackage(lookup: FileLookup, name: string) {
  const dir = await lookup(`${name}_dir.vpk`)
  if (!dir) throw new MissingFile(`${name}_dir.vpk`)
  // Every archive up front, so reads don't wait on lookups.
  const archives: ByteSource[] = []
  for (let i = 0; i < 1000; i++) {
    const file = await lookup(`${name}_${String(i).padStart(3, "0")}.vpk`)
    if (!file) break
    archives.push(file)
  }
  return Vpk.open(dir, (i) => archives[i])
}

export class MissingFile extends Error {
  path: string
  constructor(path: string) {
    super(`Couldn't find ${path}`)
    this.path = path
  }
}

/** A lookup over files from <input webkitdirectory>, wherever the tf folder sits in them. */
export function lookupFromFiles(files: File[]): FileLookup | null {
  const marker = files.find((f) => /(^|\/)tf2_misc_dir\.vpk$/i.test(f.webkitRelativePath || f.name))
  if (!marker) return null
  const rel = marker.webkitRelativePath || marker.name
  const prefix = rel.slice(0, rel.length - "tf2_misc_dir.vpk".length).toLowerCase()
  const byPath = new Map<string, File>()
  for (const f of files) {
    const p = (f.webkitRelativePath || f.name).toLowerCase()
    if (p.startsWith(prefix)) byPath.set(p.slice(prefix.length), f)
  }
  return async (path) => byPath.get(path.toLowerCase()) ?? null
}
