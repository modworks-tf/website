/**
 * Edits KeyValues text in place: finds a block by its path of keys and sets
 * values in it, leaving every other byte of the file (comments, spacing,
 * conditions, #base lines) as it was. For files we hand back to the game a
 * little changed: weapon scripts and HUD layouts.
 *
 * Text here is one character per byte (see `bytesToText`), so a file goes
 * back out exactly as it came in apart from what was changed.
 */

interface Token {
  value: string
  quoted: boolean
  start: number
  end: number
}

/** Every token in the text, with where it sits. Comments are skipped. */
function tokenize(text: string): Token[] {
  const out: Token[] = []
  const n = text.length
  // A UTF-8 byte order mark, read a byte at a time, isn't part of the first key.
  let p = text.startsWith("\xef\xbb\xbf") ? 3 : 0
  while (p < n) {
    const c = text[p]
    if (text.charCodeAt(p) <= 32) {
      p++
      continue
    }
    if (c === "/" && text[p + 1] === "/") {
      while (p < n && text[p] !== "\n") p++
      continue
    }
    if (c === "{" || c === "}") {
      out.push({ value: c, quoted: false, start: p, end: p + 1 })
      p++
      continue
    }
    if (c === '"') {
      const close = text.indexOf('"', p + 1)
      const end = close < 0 ? n : close + 1
      out.push({ value: text.slice(p + 1, close < 0 ? n : close), quoted: true, start: p, end })
      p = end
      continue
    }
    const start = p
    while (p < n && text.charCodeAt(p) > 32 && text[p] !== "{" && text[p] !== "}" && text[p] !== '"') p++
    out.push({ value: text.slice(start, p), quoted: false, start, end: p })
  }
  return out
}

const isOpen = (t?: Token) => !!t && !t.quoted && t.value === "{"
const isClose = (t?: Token) => !!t && !t.quoted && t.value === "}"
const isCondition = (t?: Token) => !!t && !t.quoted && t.value.startsWith("[")
// The game takes "#base" in quotes too, as some HUDs write it.
const isDirective = (t?: Token) => !!t && ((!t.quoted && t.value.startsWith("#")) || /^#(base|include)$/i.test(t.value))

/** A block: the tokens of its key, its braces, and the text inside. */
export interface Block {
  key: string
  /** Where its key starts. */
  keyStart: number
  /** The index of its opening brace, and of its closing one. */
  open: number
  close: number
}

/** A child of a block: a plain value or a block of its own. */
type Child = { kind: "value"; key: string; value: Token } | { kind: "block"; block: Block }

/** Reads the children of the block whose contents start at token `i`, up to its closing brace. */
function children(tokens: Token[], i: number): { items: Child[]; end: number } {
  const items: Child[] = []
  while (i < tokens.length && !isClose(tokens[i])) {
    const key = tokens[i]
    if (isOpen(key)) {
      // A block with no key: step over it.
      i = children(tokens, i + 1).end + 1
      continue
    }
    if (isDirective(key)) {
      i += 2
      continue
    }
    i++
    if (isCondition(tokens[i])) i++
    const value = tokens[i]
    if (!value) break
    if (isOpen(value)) {
      const inner = children(tokens, i + 1)
      const closeTok = tokens[inner.end]
      items.push({
        kind: "block",
        block: { key: key.value, keyStart: key.start, open: value.start, close: closeTok ? closeTok.start : -1 },
      })
      i = inner.end + 1
    } else {
      if (isClose(value)) break
      items.push({ kind: "value", key: key.value, value })
      i++
      if (isCondition(tokens[i])) i++
    }
  }
  return { items, end: i }
}

/** A parsed file, ready to look things up in. */
export class KvText {
  readonly text: string
  private tokens: Token[]

  constructor(text: string) {
    this.text = text
    this.tokens = tokenize(text)
  }

  /** The top-level blocks, in order: usually one, the file's root. */
  roots(): Block[] {
    return children(this.tokens, 0).items.flatMap((c) => (c.kind === "block" ? [c.block] : []))
  }

  /** The #base and #include lines, as the paths they name. */
  bases(): string[] {
    const out: string[] = []
    for (let i = 0; i < this.tokens.length - 1; i++) {
      const t = this.tokens[i]
      if (isDirective(t) && /^#(base|include)$/i.test(t.value)) out.push(this.tokens[i + 1].value)
    }
    return out
  }

  private itemsOf(block: Block) {
    const at = this.tokens.findIndex((t) => t.start === block.open)
    return children(this.tokens, at + 1).items
  }

  /** The child blocks of `block` named `key` (any case), in order. */
  blocks(block: Block, key: string): Block[] {
    const want = key.toLowerCase()
    return this.itemsOf(block).flatMap((c) => (c.kind === "block" && c.block.key.toLowerCase() === want ? [c.block] : []))
  }

  /** The block at a path of keys from a root ("WeaponData", "TextureData", "crosshair"). */
  find(path: string[]): Block | null {
    let level: Block[] = this.roots().filter((b) => b.key.toLowerCase() === path[0].toLowerCase())
    for (const key of path.slice(1)) level = level.flatMap((b) => this.blocks(b, key))
    return level[0] ?? null
  }

  /** Every plain value in `block` named `key`, as the tokens holding them. */
  values(block: Block, key: string) {
    const want = key.toLowerCase()
    return this.itemsOf(block).flatMap((c) => (c.kind === "value" && c.key.toLowerCase() === want ? [c.value] : []))
  }

  /** The indent the lines inside `block` use, guessed from its first one. */
  indentIn(block: Block) {
    const first = this.itemsOf(block)[0]
    const at = first ? (first.kind === "value" ? this.lineStart(first.value.start) : this.lineStart(first.block.keyStart)) : -1
    if (at >= 0) {
      const line = this.text.slice(at).match(/^[ \t]*/)![0]
      if (line) return line
    }
    return this.indentOf(block) + "\t"
  }

  /** The indent of the line `block`'s key is on. */
  indentOf(block: Block) {
    return this.text.slice(this.lineStart(block.keyStart)).match(/^[ \t]*/)![0]
  }

  private lineStart(at: number) {
    return this.text.lastIndexOf("\n", at - 1) + 1
  }

  /** The line ending the file uses. */
  get eol() {
    return this.text.includes("\r\n") ? "\r\n" : "\n"
  }
}

/** A change to make: replace text[start, end) with `text`. */
export interface Splice {
  start: number
  end: number
  text: string
}

/** Applies changes, latest first so earlier positions stay right. */
export function applySplices(text: string, splices: Splice[]) {
  let out = text
  for (const s of [...splices].sort((a, b) => b.start - a.start || b.end - a.end)) out = out.slice(0, s.start) + s.text + out.slice(s.end)
  return out
}

/**
 * The changes that set `values` in `block`: a key that's there has every one
 * of its values replaced (whatever [$condition] follows them); one that isn't
 * is added on a line of its own before the closing brace.
 */
export function setValues(kv: KvText, block: Block, values: [string, string][]): Splice[] {
  const splices: Splice[] = []
  const missing: [string, string][] = []
  for (const [key, value] of values) {
    const found = kv.values(block, key)
    if (!found.length) missing.push([key, value])
    for (const token of found) splices.push({ start: token.start, end: token.end, text: `"${value}"` })
  }
  if (missing.length) splices.push(insertBefore(kv, block, missing.map(([k, v]) => `"${k}"\t\t"${v}"`)))
  return splices
}

/** Lines to add at the end of `block`, each on its own line and indented like their neighbours. */
export function insertBefore(kv: KvText, block: Block, lines: string[]): Splice {
  const indent = kv.indentIn(block)
  const eol = kv.eol
  // Back up over the whitespace before the closing brace, so the new lines go
  // after the last real line and the brace keeps its own indent.
  let at = block.close
  while (at > block.open + 1 && /[ \t]/.test(kv.text[at - 1])) at--
  const before = kv.text.slice(block.open + 1, at)
  const lead = /\n$/.test(before) ? "" : eol
  return { start: at, end: block.close, text: `${lead}${lines.map((l) => (l ? indent + l : "")).join(eol)}${eol}${kv.indentOf(block)}` }
}

/** A new block as lines, for `insertBefore` to indent. */
export function blockLines(key: string, values: [string, string][]) {
  return [`"${key}"`, `{`, ...values.map(([k, v]) => `	"${k}"		"${v}"`), `}`]
}

/** Bytes to text one character per byte, so any file round-trips exactly. */
export function bytesToText(bytes: Uint8Array) {
  let text = ""
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return text
}

export function textToBytes(text: string) {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff
  return out
}
