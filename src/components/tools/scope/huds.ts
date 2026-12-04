/**
 * The Scope Remover's work: finds the HUDs in the player's tf/custom (or the
 * game's own when there's none), works out which one TF2 uses, and edits its
 * scripts/hudlayout.res so the HudScope element, which draws the sniper
 * scope, is out of sight. HUD files are allowed on every server, casual
 * included, unlike the scope's materials.
 *
 * Hiding HudScope through its own keys (visible, alpha, size) isn't enough in
 * casual, so it's also pinned to another element moved far off the screen,
 * which takes the scope with it. That element is HudGeiger, Half-Life 2's
 * Geiger counter: TF2 still has it but never shows it.
 *
 * TF2 mounts tf/custom's folders and .vpk files in alphabetical order and
 * takes each file from the first that has it, so the HUD in use is the first
 * with a hudlayout.res. A HUD's hudlayout.res often only #bases others;
 * blocks in the file itself win over those, so that's where the change goes.
 */

import { openPackage, type FileLookup } from "@/lib/source/game"
import { applySplices, blockLines, bytesToText, insertBefore, KvText, setValues, textToBytes, type Splice } from "@/lib/source/kv-edit"
import { Vpk, type ByteSource } from "@/lib/source/vpk"
import type { ZipEntry } from "@/lib/zip"

const LAYOUT = "scripts/hudlayout.res"
/** A folder that sorts before any HUD's, for HUDs we can't edit in place. */
export const OVERRIDE_FOLDER = "!noscope"
const MARKER = "// Sniper scope removed by modworks.tf's Scope Remover"
export const BACKUP = "hudlayout_backup.res"
/** The element the scope is pinned to, and where it's moved. */
const ANCHOR = "HudGeiger"
const OFFSCREEN = "9999"
const HIDDEN: [string, string][] = [
  ["fieldName", "HudScope"],
  ["visible", "0"],
  ["enabled", "0"],
  ["alpha", "0"],
  ["xpos", "0"],
  ["ypos", "0"],
  ["wide", "0"],
  ["tall", "0"],
  ["pin_to_sibling", ANCHOR],
]
const MOVED: [string, string][] = [
  ["fieldName", ANCHOR],
  ["xpos", OFFSCREEN],
  ["ypos", OFFSCREEN],
  ["wide", "0"],
  ["tall", "0"],
]
/** Each block the file changes, with the keys it sets. */
const EDITS: [string, [string, string][]][] = [
  [ANCHOR, MOVED],
  ["HudScope", HIDDEN],
]

export interface Hud {
  /** Its folder's or .vpk's name in tf/custom, or "TF2's default HUD". */
  name: string
  kind: "folder" | "vpk" | "default"
  /** Reads a file in the HUD by its path there ("scripts/hudlayout.res"). */
  read: (path: string) => Promise<Uint8Array | null>
}

export interface HudScan {
  /** HUDs with a hudlayout.res, in the order TF2 looks in them: the first is in use. */
  huds: Hud[]
  /** Whether the game's own files were there, so the default HUD is too. */
  hasGame: boolean
  /** Whether tf/custom has our override folder from an earlier run, which TF2 reads before any HUD. */
  hasOverride: boolean
}

const sortKey = (name: string) => name.toLowerCase()

/**
 * Looks through files from a folder picker for HUDs. Takes the tf folder
 * (best: it has the default HUD too), tf/custom, or a single HUD's folder.
 */
export async function scanFiles(files: File[]): Promise<HudScan> {
  const entries = files.map((f) => ({ path: (f.webkitRelativePath || f.name).replace(/\\/g, "/"), file: f }))
  const byPath = new Map(entries.map((e) => [e.path.toLowerCase(), e.file]))
  const lookupUnder = (prefix: string): FileLookup => async (path) => byPath.get((prefix + path).toLowerCase()) ?? null

  // Where tf/custom sits in what was picked.
  const misc = entries.find((e) => /(^|\/)tf2_misc_dir\.vpk$/i.test(e.path))
  const tfPrefix = misc ? misc.path.slice(0, misc.path.length - "tf2_misc_dir.vpk".length) : null
  const top = entries[0]?.path.split("/")[0] ?? ""
  const customPrefix: string | null = tfPrefix !== null ? `${tfPrefix}custom/` : top.toLowerCase() === "custom" ? `${top}/` : null

  const huds: Hud[] = []
  let hasOverride = false
  if (customPrefix === null) {
    // A HUD's own folder, picked on its own.
    if (byPath.has(`${top}/${LAYOUT}`.toLowerCase())) huds.push({ name: top, kind: "folder", read: readVia(lookupUnder(`${top}/`)) })
  } else {
    const lowerPrefix = customPrefix.toLowerCase()
    const inCustom = entries.filter((e) => e.path.toLowerCase().startsWith(lowerPrefix)).map((e) => ({ ...e, rest: e.path.slice(customPrefix!.length) }))
    const found: Hud[] = []
    // Folders with a hudlayout.res.
    for (const e of inCustom) {
      const match = e.rest.match(/^([^/]+)\/scripts\/hudlayout\.res$/i)
      if (match) found.push({ name: match[1], kind: "folder", read: readVia(lookupUnder(`${customPrefix}${match[1]}/`)) })
    }
    // .vpk files with one: name.vpk on its own, or name_dir.vpk and its numbered archives.
    const loose = new Map(inCustom.filter((e) => !e.rest.includes("/")).map((e) => [e.rest.toLowerCase(), e.file]))
    for (const [lower, file] of loose) {
      if (!lower.endsWith(".vpk") || /_\d{3}\.vpk$/.test(lower)) continue
      const base = lower.replace(/(_dir)?\.vpk$/, "")
      try {
        const vpk = await Vpk.open(file, (i) => loose.get(`${base}_${String(i).padStart(3, "0")}.vpk`) as ByteSource | undefined)
        if (!vpk.has(LAYOUT)) continue
        const name = file.name.replace(/(_dir)?\.vpk$/i, "")
        found.push({ name: `${name}.vpk`, kind: "vpk", read: (path) => vpk.read(path) })
      } catch {
        // Not a package we can read; it can't be the HUD either.
      }
    }
    found.sort((a, b) => (sortKey(a.name) < sortKey(b.name) ? -1 : sortKey(a.name) > sortKey(b.name) ? 1 : 0))
    // Our own override folder isn't a HUD; it's skipped, so running this again edits the HUD under it.
    hasOverride = found.some((h) => h.name.toLowerCase() === OVERRIDE_FOLDER)
    huds.push(...found.filter((h) => h.name.toLowerCase() !== OVERRIDE_FOLDER))
  }

  if (tfPrefix !== null) {
    const game = await openPackage(lookupUnder(tfPrefix), "tf2_misc")
    huds.push({ name: "TF2's default HUD", kind: "default", read: (path) => game.read(path) })
  }
  return { huds, hasGame: tfPrefix !== null, hasOverride }
}

function readVia(lookup: FileLookup) {
  return async (path: string) => {
    const file = await lookup(path)
    return file ? new Uint8Array(await file.slice(0, file.size).arrayBuffer()) : null
  }
}

/** A path from a #base line, made relative to the HUD's root. */
function resolve(from: string, base: string) {
  const parts = from.split("/").slice(0, -1)
  for (const part of base.replace(/\\/g, "/").split("/")) {
    if (part === "..") parts.pop()
    else if (part && part !== ".") parts.push(part)
  }
  return parts.join("/")
}

/**
 * Whether the HUD hides the scope the way that holds in casual already:
 * HudScope pinned to an element that's off the screen. Keys are taken as the
 * game merges them, the file's own first, then each #base in order.
 */
export async function scopeHidden(hud: Hud): Promise<boolean> {
  const merged = new Map<string, string>()
  const seen = new Set<string>()
  const get = (block: string, key: string) => merged.get(`${block}/${key}`.toLowerCase())?.trim()
  async function visit(path: string, depth: number) {
    if (depth > 8 || seen.has(path)) return
    seen.add(path)
    const bytes = await hud.read(path)
    if (!bytes) return
    const kv = new KvText(bytesToText(bytes))
    const root = kv.roots()[0]
    if (root)
      for (const name of ["HudScope", ANCHOR])
        for (const block of kv.blocks(root, name))
          for (const key of ["pin_to_sibling", "xpos", "ypos"]) {
            const found = kv.values(block, key)
            const id = `${name}/${key}`.toLowerCase()
            if (found.length && !merged.has(id)) merged.set(id, found[found.length - 1].value)
          }
    for (const base of kv.bases()) await visit(resolve(path, base), depth + 1)
  }
  await visit(LAYOUT, 0)
  // Only HudGeiger counts as the anchor: it's the one this tool moves.
  if (get("HudScope", "pin_to_sibling")?.toLowerCase() !== ANCHOR.toLowerCase()) return false
  const far = (value?: string) => Math.abs(parseFloat((value ?? "").replace(/^[a-z]+/i, ""))) >= 2000
  return far(get(ANCHOR, "xpos")) || far(get(ANCHOR, "ypos"))
}

/** The HUD's hudlayout.res with HudScope hidden and pinned off the screen, in the file itself. */
export function hideScope(layout: string) {
  const kv = new KvText(layout)
  const eol = kv.eol
  const splices: Splice[] = []
  const root = kv.roots()[0]
  if (!root) {
    // Only #base lines: add a root of our own. Its name doesn't matter to the merge.
    const lead = /\n$/.test(layout) || !layout ? "" : eol
    const inner = EDITS.flatMap(([name, values], i) => [...(i ? [""] : []), ...blockLines(name, values)])
    const lines = ["", `"Resource/HudLayout"`, "{", ...inner.map((l) => (l ? `\t${l}` : l)), "}", ""]
    splices.push({ start: layout.length, end: layout.length, text: lead + lines.join(eol) })
  } else {
    const added: string[] = []
    for (const [name, values] of EDITS) {
      const blocks = kv.blocks(root, name)
      for (const block of blocks) splices.push(...setValues(kv, block, values))
      if (!blocks.length) added.push("", ...blockLines(name, values))
    }
    // One insertion for both, so they don't land on the same spot as two splices.
    if (added.length) splices.push(insertBefore(kv, root, added))
  }
  const body = applySplices(layout, splices)
  if (body.includes(MARKER)) return body
  // After a UTF-8 byte order mark, which only counts at the very start.
  const bom = body.startsWith("\xef\xbb\xbf") ? "\xef\xbb\xbf" : ""
  return `${bom}${MARKER}${eol}${body.slice(bom.length)}`
}

/** The files to drop into the tf folder, for `hud`. */
export async function scopeFiles(hud: Hud): Promise<{ entries: ZipEntry[]; target: string; replaces: boolean }> {
  const bytes = await hud.read(LAYOUT)
  if (!bytes) throw new Error(`Couldn't read ${hud.name}'s ${LAYOUT}`)
  if (bytes[0] === 0xff || bytes[0] === 0xfe) throw new Error(`${hud.name}'s hudlayout.res is UTF-16, which this can't edit yet`)
  const original = bytesToText(bytes)
  const edited = textToBytes(hideScope(original))
  // A HUD folder is edited in place, keeping the original beside it the first
  // time. A .vpk can't be, and the default HUD isn't in tf/custom at all, so
  // those get a folder of their own that TF2 reads first.
  if (hud.kind === "folder") {
    const dir = `custom/${hud.name}/scripts`
    const entries: ZipEntry[] = [{ name: `${dir}/hudlayout.res`, data: edited }]
    if (!original.includes(MARKER)) entries.push({ name: `${dir}/${BACKUP}`, data: bytes })
    return { entries, target: `tf/${dir}/hudlayout.res`, replaces: true }
  }
  const dir = `custom/${OVERRIDE_FOLDER}/scripts`
  return { entries: [{ name: `${dir}/hudlayout.res`, data: edited }], target: `tf/${dir}/hudlayout.res`, replaces: false }
}

export function readme(hud: Hud) {
  const lines =
    hud.kind === "folder"
      ? [
          `The sniper scope, removed from ${hud.name} by modworks.tf's Scope Remover.`,
          ``,
          `1. Drag the "custom" folder in this zip onto your tf folder, and replace the file when asked.`,
          `   It changes one file: custom/${hud.name}/scripts/hudlayout.res, where HudScope is now hidden`,
          `   and pinned to ${ANCHOR}, moved off the screen (hiding it alone doesn't hold in casual),`,
          `   and adds ${BACKUP} beside it: your HUD's hudlayout.res as it was. TF2 doesn't read the backup.`,
          `2. In game, type hud_reloadscheme in the console; no restart needed.`,
          `   Works on every server, casual included.`,
          ``,
          `To bring the scope back: in custom/${hud.name}/scripts, delete hudlayout.res, rename`,
          `${BACKUP} to hudlayout.res, and type hud_reloadscheme. Reinstalling the HUD works too.`,
          `Updating the HUD brings the scope back as well; run the Scope Remover again.`,
          `(When the HUD's file was already changed by the Scope Remover, the zip has no backup,`,
          `so the one from the first time isn't replaced.)`,
        ]
      : [
          `The sniper scope, removed from ${hud.name} by modworks.tf's Scope Remover.`,
          ``,
          `1. Drag the "custom" folder in this zip onto your tf folder.`,
          `   It adds custom/${OVERRIDE_FOLDER}, whose name sorts first so TF2 reads its hudlayout.res`,
          `   before ${hud.kind === "vpk" ? hud.name : "the game's own"}.`,
          `2. Restart TF2: it only finds new folders in tf/custom when it starts.`,
          `   (hud_reloadscheme is enough later on, once the folder is there.)`,
          `   Works on every server, casual included.`,
          ``,
          `To bring the scope back, delete the ${OVERRIDE_FOLDER} folder.`,
          hud.kind === "vpk"
            ? `When ${hud.name} updates, run the Scope Remover again so the two match.`
            : `If you install a HUD later, run the Scope Remover again for it and delete ${OVERRIDE_FOLDER}.`,
        ]
  return [...lines, ``].join("\r\n")
}
