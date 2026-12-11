/**
 * The player's TF2 install, read where it sits: the tf folder's packages
 * (tf2_misc for models and scripts, tf2_textures for textures), the few
 * loose files we need and, for tools that ask, the mods in tf/custom.
 * Works from the files of a picked folder (an <input webkitdirectory>:
 * Chrome's folder picker refuses anything under Program Files, where Steam
 * puts TF2) or, in tests, anything that can hand over a Blob by path.
 */

import { Vpk, type ByteSource } from "./vpk"

/**
 * Finds a file in the tf folder by its path there ("tf2_misc_dir.vpk").
 * `paths`, when the lookup knows them, is every file in the folder, as
 * named there: what tf/custom is read from.
 */
export type FileLookup = ((path: string) => Promise<ByteSource | null>) & { paths?: readonly string[] }

/** A mod in tf/custom: a folder or a .vpk. */
export interface CustomMod {
  /** Its name in tf/custom ("hud", "lilith.vpk"). */
  name: string
  has(path: string): boolean
  read(path: string): Promise<Uint8Array | null>
}

export interface OpenOptions {
  /**
   * Read tf/custom too, as the game does: its mods before the game's own
   * files. Called for each mod; false leaves that one out.
   */
  custom?: (mod: CustomMod) => boolean
}

export class GameFiles {
  private misc: Vpk
  private textures: Vpk
  private loose: FileLookup
  private cache = new Map<string, Promise<Uint8Array | null>>()
  /** The mods in tf/custom being read, in the order TF2 reads them: the first with a file wins. */
  readonly custom: CustomMod[]
  private useCustom = true

  private constructor(misc: Vpk, textures: Vpk, loose: FileLookup, custom: CustomMod[]) {
    this.misc = misc
    this.textures = textures
    this.loose = loose
    this.custom = custom
  }

  static async open(lookup: FileLookup, options: OpenOptions = {}) {
    const [misc, textures, custom] = await Promise.all([
      openPackage(lookup, "tf2_misc"),
      openPackage(lookup, "tf2_textures"),
      options.custom ? openCustom(lookup) : [],
    ])
    return new GameFiles(misc, textures, lookup, options.custom ? custom.filter(options.custom) : [])
  }

  /** Whether files come from tf/custom first, or only from the game's own packages. */
  get customOn() {
    return this.useCustom && this.custom.length > 0
  }

  setCustom(on: boolean) {
    if (on === this.useCustom) return
    this.useCustom = on
    this.cache.clear()
  }

  /** The mod in tf/custom the game reads `path` from, or null for the game's own (or with tf/custom off). */
  from(path: string): CustomMod | null {
    return this.useCustom ? this.provider(path) : null
  }

  /** The mod in tf/custom that has `path` first, whether or not tf/custom is being read. */
  provider(path: string): CustomMod | null {
    const key = normalize(path)
    return this.custom.find((mod) => mod.has(key)) ?? null
  }

  /** Every mod in tf/custom that has `path`, in the order TF2 reads them. */
  providers(path: string): CustomMod[] {
    const key = normalize(path)
    return this.custom.filter((mod) => mod.has(key))
  }

  /** A file as the game finds it: from tf/custom (when on), then models and scripts, then textures. */
  read(path: string): Promise<Uint8Array | null> {
    const key = normalize(path)
    let hit = this.cache.get(key)
    if (!hit) {
      const mod = this.from(key)
      hit = (async () => (mod && (await mod.read(key))) ?? (await this.misc.read(key)) ?? (await this.textures.read(key)))()
      this.cache.set(key, hit)
    }
    return hit
  }

  /** A file from the game's own packages, whatever tf/custom has. */
  readGame(path: string): Promise<Uint8Array | null> {
    const key = normalize(path)
    return (async () => (await this.misc.read(key)) ?? (await this.textures.read(key)))()
  }

  /** A loose file in the tf folder (scripts/items/items_game.txt). */
  async readLoose(path: string): Promise<Uint8Array | null> {
    const file = await this.loose(path)
    if (!file) return null
    return readAll(file)
  }
}

const normalize = (path: string) => path.toLowerCase().replace(/\\/g, "/").replace(/^\/+/, "")
const readAll = async (file: ByteSource) => new Uint8Array(await file.slice(0, file.size).arrayBuffer())

/** One of the game's packages by name ("tf2_misc"): its _dir.vpk and numbered archives. */
export async function openPackage(lookup: FileLookup, name: string) {
  const dir = await lookup(`${name}_dir.vpk`)
  if (!dir) throw new MissingFile(`${name}_dir.vpk`)
  return Vpk.open(dir, await archivesOf(lookup, name))
}

/** A package's numbered archives (name_000.vpk on), all found up front so reads don't wait on lookups. */
async function archivesOf(lookup: FileLookup, name: string) {
  const archives: ByteSource[] = []
  for (let i = 0; i < 1000; i++) {
    const file = await lookup(`${name}_${String(i).padStart(3, "0")}.vpk`)
    if (!file) break
    archives.push(file)
  }
  return (i: number) => archives[i]
}

/**
 * The mods in tf/custom, as TF2 mounts them: each folder in it, and each
 * .vpk (a split one by its _dir.vpk, its numbered archives beside it).
 * Sorted by name, which is the order the game reads them in, so the first
 * mod with a file is the one whose file the game uses. A .vpk that won't
 * open is left out, as the game leaves it.
 */
export async function openCustom(lookup: FileLookup): Promise<CustomMod[]> {
  const folders = new Map<string, Set<string>>()
  const vpks: string[] = []
  for (const path of lookup.paths ?? []) {
    const p = path.replace(/\\/g, "/")
    if (!/^custom\//i.test(p)) continue
    const rest = p.slice("custom/".length)
    const slash = rest.indexOf("/")
    if (slash < 0) {
      if (/\.vpk$/i.test(rest) && !/_\d{3}\.vpk$/i.test(rest)) vpks.push(rest)
      continue
    }
    const name = rest.slice(0, slash)
    let files = folders.get(name)
    if (!files) folders.set(name, (files = new Set()))
    files.add(rest.slice(slash + 1).toLowerCase())
  }

  const mods: CustomMod[] = []
  for (const [name, files] of folders) {
    mods.push({
      name,
      has: (path) => files.has(normalize(path)),
      read: async (path) => {
        const file = files.has(normalize(path)) ? await lookup(`custom/${name}/${normalize(path)}`) : null
        return file ? readAll(file) : null
      },
    })
  }
  await Promise.all(
    vpks.map(async (name) => {
      try {
        const dir = await lookup(`custom/${name}`)
        if (!dir) return
        const split = name.match(/^(.*)_dir\.vpk$/i)
        const vpk = await Vpk.open(dir, split ? await archivesOf(lookup, `custom/${split[1]}`) : undefined)
        mods.push({ name, has: (path) => vpk.has(path), read: (path) => vpk.read(path) })
      } catch {}
    })
  )
  const key = (name: string) => name.toLowerCase()
  return mods.sort((a, b) => (key(a.name) < key(b.name) ? -1 : key(a.name) > key(b.name) ? 1 : 0))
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
  const paths: string[] = []
  for (const f of files) {
    const full = f.webkitRelativePath || f.name
    if (!full.toLowerCase().startsWith(prefix)) continue
    const p = full.slice(prefix.length)
    byPath.set(p.toLowerCase(), f)
    paths.push(p)
  }
  return Object.assign(async (path: string) => byPath.get(path.toLowerCase()) ?? null, { paths })
}
