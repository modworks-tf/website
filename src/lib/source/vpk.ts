/**
 * Valve's VPK packages: reading files out of the game's own (a _dir.vpk and
 * its numbered archives, read straight from the files the player picks, so
 * nothing is uploaded) and writing a small one for tf/custom.
 *
 * Layout per the Valve Developer Wiki's "VPK file format": a header, then a
 * tree of extension > directory > file name, each file with its CRC, any
 * bytes kept in the tree itself, and where the rest lives.
 */

import { md5 } from "../md5"
import { crc32 } from "../zip"

const SIGNATURE = 0x55aa1234
/** The archive index meaning "in the _dir.vpk itself, after the tree". */
const IN_DIR = 0x7fff

interface Entry {
  archive: number
  offset: number
  length: number
  preload: Uint8Array
}

/** Anything that can hand over a slice of bytes: a File, a Blob. */
export interface ByteSource {
  size: number
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> }
}

export class Vpk {
  private entries: Map<string, Entry>
  private dir: ByteSource
  private dataStart: number
  private archive: (index: number) => ByteSource | undefined

  private constructor(
    entries: Map<string, Entry>,
    dir: ByteSource,
    dataStart: number,
    archive: (index: number) => ByteSource | undefined
  ) {
    this.entries = entries
    this.dir = dir
    this.dataStart = dataStart
    this.archive = archive
  }

  /**
   * Opens a package from its _dir.vpk; `archive` finds the numbered files
   * (tf2_misc_007.vpk is index 7) when a file lives in one.
   */
  static async open(dir: ByteSource, archive: (index: number) => ByteSource | undefined = () => undefined) {
    const head = new DataView(await dir.slice(0, 28).arrayBuffer())
    if (head.getUint32(0, true) !== SIGNATURE) throw new Error("Not a VPK file")
    const version = head.getUint32(4, true)
    const treeSize = head.getUint32(8, true)
    const headerSize = version === 2 ? 28 : version === 1 ? 12 : -1
    if (headerSize < 0) throw new Error(`VPK version ${version} isn't supported`)
    const tree = new Uint8Array(await dir.slice(headerSize, headerSize + treeSize).arrayBuffer())
    const view = new DataView(tree.buffer)
    const decoder = new TextDecoder("latin1")
    const entries = new Map<string, Entry>()
    let p = 0
    const string = () => {
      const end = tree.indexOf(0, p)
      const s = decoder.decode(tree.subarray(p, end))
      p = end + 1
      return s
    }
    for (;;) {
      const ext = string()
      if (!ext) break
      for (;;) {
        const path = string()
        if (!path) break
        for (;;) {
          const name = string()
          if (!name) break
          const preloadBytes = view.getUint16(p + 4, true)
          const archiveIndex = view.getUint16(p + 6, true)
          const offset = view.getUint32(p + 8, true)
          const length = view.getUint32(p + 12, true)
          p += 18
          const preload = tree.slice(p, p + preloadBytes)
          p += preloadBytes
          const full = `${path === " " ? "" : `${path}/`}${name}${ext === " " ? "" : `.${ext}`}`.toLowerCase()
          entries.set(full, { archive: archiveIndex, offset, length, preload })
        }
      }
    }
    return new Vpk(entries, dir, headerSize + treeSize, archive)
  }

  has(path: string) {
    return this.entries.has(normalize(path))
  }

  /** Every path in the package that starts with `prefix`. */
  list(prefix = "") {
    const want = normalize(prefix)
    return [...this.entries.keys()].filter((path) => path.startsWith(want))
  }

  async read(path: string): Promise<Uint8Array | null> {
    const entry = this.entries.get(normalize(path))
    if (!entry) return null
    if (!entry.length) return entry.preload
    const source = entry.archive === IN_DIR ? this.dir : this.archive(entry.archive)
    if (!source) throw new Error(`The package's archive ${String(entry.archive).padStart(3, "0")} is missing`)
    const start = entry.archive === IN_DIR ? this.dataStart + entry.offset : entry.offset
    const data = new Uint8Array(await source.slice(start, start + entry.length).arrayBuffer())
    if (!entry.preload.length) return data
    const out = new Uint8Array(entry.preload.length + data.length)
    out.set(entry.preload)
    out.set(data, entry.preload.length)
    return out
  }
}

const normalize = (path: string) => path.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase()

/**
 * Writes a version 2 VPK with every file inside it, the kind TF2 loads from
 * tf/custom as it is (Valve's own vpk.exe makes the same).
 *
 * Version 2, not 1: TF2 reads a single-file VPK's data as starting after a
 * version 2 header (28 bytes) whatever version the file says, so the 12-byte
 * version 1 header left every file 16 bytes off and the game read garbage.
 * After the data, as Valve writes it: an empty archive MD5 section, then the
 * three MD5s of the "other" section (the tree, that empty section, and
 * everything before the last of them).
 */
export function writeVpk(files: { path: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder()
  // Grouped as the format wants: extension, then directory, then file.
  const tree = new Map<string, Map<string, { name: string; data: Uint8Array }[]>>()
  for (const file of files) {
    const path = normalize(file.path)
    const slash = path.lastIndexOf("/")
    const dir = slash < 0 ? " " : path.slice(0, slash)
    const base = path.slice(slash + 1)
    const dot = base.lastIndexOf(".")
    const ext = dot < 0 ? " " : base.slice(dot + 1)
    const name = dot < 0 ? base : base.slice(0, dot)
    if (!tree.has(ext)) tree.set(ext, new Map())
    const dirs = tree.get(ext)!
    if (!dirs.has(dir)) dirs.set(dir, [])
    dirs.get(dir)!.push({ name, data: file.data })
  }

  const parts: Uint8Array[] = []
  const blobs: Uint8Array[] = []
  let dataOffset = 0
  const str = (s: string) => parts.push(encoder.encode(s), new Uint8Array(1))
  for (const [ext, dirs] of tree) {
    str(ext)
    for (const [dir, names] of dirs) {
      str(dir)
      for (const { name, data } of names) {
        str(name)
        const entry = new Uint8Array(18)
        const v = new DataView(entry.buffer)
        v.setUint32(0, crc32(data), true)
        v.setUint16(4, 0, true)
        v.setUint16(6, IN_DIR, true)
        v.setUint32(8, dataOffset, true)
        v.setUint32(12, data.length, true)
        v.setUint16(16, 0xffff, true)
        parts.push(entry)
        blobs.push(data)
        dataOffset += data.length
      }
      parts.push(new Uint8Array(1))
    }
    parts.push(new Uint8Array(1))
  }
  parts.push(new Uint8Array(1))

  const treeSize = parts.reduce((n, part) => n + part.length, 0)
  const HEADER = 28
  const OTHER_MD5 = 48
  const out = new Uint8Array(HEADER + treeSize + dataOffset + OTHER_MD5)
  const head = new DataView(out.buffer)
  head.setUint32(0, SIGNATURE, true)
  head.setUint32(4, 2, true)
  head.setUint32(8, treeSize, true)
  head.setUint32(12, dataOffset, true) // file data section
  head.setUint32(16, 0, true) // archive MD5 section: no numbered archives
  head.setUint32(20, OTHER_MD5, true)
  head.setUint32(24, 0, true) // signature section: unsigned
  let p = HEADER
  for (const part of [...parts, ...blobs]) {
    out.set(part, p)
    p += part.length
  }
  out.set(md5(out.subarray(HEADER, HEADER + treeSize)), p)
  out.set(md5(new Uint8Array(0)), p + 16)
  out.set(md5(out.subarray(0, p + 32)), p + 32)
  return out
}
