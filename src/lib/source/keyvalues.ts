/**
 * Valve's KeyValues text: materials (.vmt), items_game.txt, weapon scripts and
 * localization files. Keys are lowercased; a key that appears twice with
 * blocks under it has the blocks merged, and a repeated plain value keeps the
 * last one, as the game's own reader ends up doing for what we read.
 */

export type KeyValues = { [key: string]: string | KeyValues }

/**
 * `escapes` reads \" \\ \n and \t inside quotes, as localization files need.
 * Everything else (materials, items_game) is read without them, like the
 * engine does, so a path such as "models\weapons\v_bat" keeps its backslashes.
 */
export function parseKeyValues(text: string, { escapes = false } = {}): KeyValues {
  let p = 0
  const n = text.length

  /** The next token: a string, "{" or "}", or null at the end. */
  function token(): { value: string; quoted: boolean } | null {
    for (;;) {
      while (p < n && text.charCodeAt(p) <= 32) p++
      if (p >= n) return null
      if (text[p] === "/" && text[p + 1] === "/") {
        while (p < n && text[p] !== "\n") p++
        continue
      }
      break
    }
    const c = text[p]
    if (c === "{" || c === "}") {
      p++
      return { value: c, quoted: false }
    }
    if (c === '"') {
      p++
      let out = ""
      let start = p
      while (p < n && text[p] !== '"') {
        if (escapes && text[p] === "\\" && p + 1 < n) {
          out += text.slice(start, p)
          const e = text[p + 1]
          out += e === "n" ? "\n" : e === "t" ? "\t" : e
          p += 2
          start = p
          continue
        }
        p++
      }
      out += text.slice(start, p)
      p++
      return { value: out, quoted: true }
    }
    const start = p
    while (p < n && text.charCodeAt(p) > 32 && text[p] !== "{" && text[p] !== "}" && text[p] !== '"') p++
    return { value: text.slice(start, p), quoted: false }
  }

  /** Skips a [$PLATFORM] condition after a key or value, if there is one. */
  function skipCondition() {
    let q = p
    while (q < n && (text[q] === " " || text[q] === "\t")) q++
    if (text[q] === "[") {
      const end = text.indexOf("]", q)
      if (end > 0) p = end + 1
    }
  }

  function block(into: KeyValues) {
    for (;;) {
      const key = token()
      if (!key || (key.value === "}" && !key.quoted)) return
      if (key.value === "{" && !key.quoted) {
        // A block with no key: read it and drop it.
        block({})
        continue
      }
      // #base and #include lines name other files; nothing to merge here.
      if (!key.quoted && key.value.startsWith("#")) {
        token()
        continue
      }
      skipCondition()
      const value = token()
      if (!value) return
      const name = key.value.toLowerCase()
      if (value.value === "{" && !value.quoted) {
        const existing = into[name]
        const target: KeyValues = typeof existing === "object" ? existing : {}
        block(target)
        into[name] = target
      } else {
        skipCondition()
        if (value.value === "}" && !value.quoted) return
        into[name] = value.value
      }
    }
  }

  const root: KeyValues = {}
  block(root)
  return root
}

export const kvString = (kv: KeyValues | string | undefined, key: string) => {
  if (!kv || typeof kv === "string") return undefined
  const v = kv[key.toLowerCase()]
  return typeof v === "string" ? v : undefined
}

export const kvBlock = (kv: KeyValues | string | undefined, key: string) => {
  if (!kv || typeof kv === "string") return undefined
  const v = kv[key.toLowerCase()]
  return typeof v === "object" ? v : undefined
}

/** Text from a file that may be UTF-16 (localization) or UTF-8. */
export function decodeText(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2))
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(bytes.subarray(3))
  return new TextDecoder().decode(bytes)
}
