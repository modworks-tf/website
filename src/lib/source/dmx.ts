/**
 * Valve's binary DMX files, as particle systems (.pcf) use them: read into
 * elements with typed attributes, changed, and written back byte for byte
 * the way the game wrote them. Covers encoding versions 2 to 5 (TF2's
 * particles are version 2). Layout per the Valve Developer Wiki's "DMX" and
 * dmserializerbinary.cpp in the Source SDK.
 */

export const AT = {
  ELEMENT: 1,
  INT: 2,
  FLOAT: 3,
  BOOL: 4,
  STRING: 5,
  VOID: 6,
  OBJECTID: 7,
  COLOR: 8,
  VECTOR2: 9,
  VECTOR3: 10,
  VECTOR4: 11,
  QANGLE: 12,
  QUATERNION: 13,
  MATRIX: 14,
} as const
/** An array type is its element's type plus this. */
const ARRAY = 14

/** A value as read: numbers, strings, element indices, raw bytes, or a list of those. */
export type DmxValue = number | boolean | string | Uint8Array | number[] | DmxValue[] | null

export interface DmxAttribute {
  name: string
  type: number
  value: DmxValue
}

export interface DmxElement {
  type: string
  name: string
  guid: Uint8Array
  attributes: DmxAttribute[]
}

export interface Dmx {
  header: string
  version: number
  elements: DmxElement[]
}

/** Float counts of the fixed-size vector types. */
const FLOATS: Record<number, number> = {
  [AT.VECTOR2]: 2,
  [AT.VECTOR3]: 3,
  [AT.VECTOR4]: 4,
  [AT.QANGLE]: 3,
  [AT.QUATERNION]: 4,
  [AT.MATRIX]: 16,
}

const text = new TextDecoder()
const encoder = new TextEncoder()

export function parseDmx(bytes: Uint8Array): Dmx {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 0
  const cstr = () => {
    const end = bytes.indexOf(0, at)
    if (end < 0) throw new Error("DMX string runs off the end")
    const s = text.decode(bytes.subarray(at, end))
    at = end + 1
    return s
  }
  const i32 = () => ((at += 4), v.getInt32(at - 4, true))
  const u16 = () => ((at += 2), v.getUint16(at - 2, true))
  const f32 = () => ((at += 4), v.getFloat32(at - 4, true))

  const header = cstr()
  const m = /binary (\d+)/.exec(header)
  if (!m) throw new Error("Not a binary DMX file")
  const version = Number(m[1])
  if (version < 2 || version > 5) throw new Error(`DMX binary version ${version} isn't supported`)

  const strings: string[] = []
  const count = version >= 4 ? i32() : u16()
  for (let i = 0; i < count; i++) strings.push(cstr())
  const index = () => strings[version >= 5 ? i32() : u16()]

  const elements: DmxElement[] = []
  const elementCount = i32()
  for (let i = 0; i < elementCount; i++) {
    const type = index()
    const name = version >= 4 ? index() : cstr()
    const guid = bytes.slice(at, at + 16)
    at += 16
    elements.push({ type, name, guid, attributes: [] })
  }

  const one = (type: number, inArray: boolean): DmxValue => {
    switch (type) {
      case AT.ELEMENT: {
        const i = i32()
        if (i === -2) return cstr() // an element in another file, by GUID string
        return i
      }
      case AT.INT:
        return i32()
      case AT.FLOAT:
        return f32()
      case AT.BOOL:
        return bytes[at++] !== 0
      case AT.STRING:
        // Version 4 and up keep single strings in the table, but not strings in arrays.
        return version >= 4 && !inArray ? index() : cstr()
      case AT.VOID: {
        const n = i32()
        const b = bytes.slice(at, at + n)
        at += n
        return b
      }
      case AT.OBJECTID: {
        const b = bytes.slice(at, at + 16)
        at += 16
        return b
      }
      case AT.COLOR: {
        const c = [bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]
        at += 4
        return c
      }
      default: {
        const n = FLOATS[type]
        if (!n) throw new Error(`Unknown DMX attribute type ${type}`)
        const out: number[] = []
        for (let k = 0; k < n; k++) out.push(f32())
        return out
      }
    }
  }

  for (const el of elements) {
    const n = i32()
    for (let k = 0; k < n; k++) {
      const name = index()
      const type = bytes[at++]
      let value: DmxValue
      if (type > ARRAY) {
        const len = i32()
        const list: DmxValue[] = []
        for (let j = 0; j < len; j++) list.push(one(type - ARRAY, true))
        value = list
      } else value = one(type, false)
      el.attributes.push({ name, type, value })
    }
  }
  // Valve pads its files with spaces after the last element.
  for (let i = at; i < bytes.length; i++)
    if (bytes[i] !== 0x20 && bytes[i] !== 0) throw new Error(`DMX file has extra data after byte ${at}`)
  return { header, version, elements }
}

export function writeDmx(dmx: Dmx): Uint8Array {
  const { version } = dmx
  // The string table: element types, attribute names and (from version 4) names and string values.
  const strings: string[] = []
  const seen = new Map<string, number>()
  const add = (s: string) => {
    if (!seen.has(s)) {
      seen.set(s, strings.length)
      strings.push(s)
    }
  }
  for (const el of dmx.elements) {
    add(el.type)
    if (version >= 4) add(el.name)
  }
  for (const el of dmx.elements)
    for (const a of el.attributes) {
      add(a.name)
      if (version >= 4 && a.type === AT.STRING) add(a.value as string)
    }

  // Sorted, as Valve's tools write it.
  strings.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  strings.forEach((s, i) => seen.set(s, i))

  const chunks: Uint8Array[] = []
  let size = 0
  const push = (b: Uint8Array) => {
    chunks.push(b)
    size += b.length
  }
  const cstr = (s: string) => {
    const b = encoder.encode(s)
    const out = new Uint8Array(b.length + 1)
    out.set(b)
    push(out)
  }
  const num = (n: number, kind: "i32" | "u16" | "f32") => {
    const b = new Uint8Array(kind === "u16" ? 2 : 4)
    const d = new DataView(b.buffer)
    if (kind === "i32") d.setInt32(0, n, true)
    else if (kind === "u16") d.setUint16(0, n, true)
    else d.setFloat32(0, n, true)
    push(b)
  }
  const index = (s: string) => num(seen.get(s)!, version >= 5 ? "i32" : "u16")

  cstr(dmx.header)
  num(strings.length, version >= 4 ? "i32" : "u16")
  for (const s of strings) cstr(s)
  num(dmx.elements.length, "i32")
  for (const el of dmx.elements) {
    index(el.type)
    if (version >= 4) index(el.name)
    else cstr(el.name)
    push(el.guid)
  }

  const one = (type: number, value: DmxValue, inArray: boolean) => {
    switch (type) {
      case AT.ELEMENT:
        if (typeof value === "string") {
          num(-2, "i32")
          cstr(value)
        } else num(value === null ? -1 : (value as number), "i32")
        return
      case AT.INT:
        return num(value as number, "i32")
      case AT.FLOAT:
        return num(value as number, "f32")
      case AT.BOOL:
        return push(new Uint8Array([value ? 1 : 0]))
      case AT.STRING:
        return version >= 4 && !inArray ? index(value as string) : cstr(value as string)
      case AT.VOID:
        num((value as Uint8Array).length, "i32")
        return push(value as Uint8Array)
      case AT.OBJECTID:
        return push(value as Uint8Array)
      case AT.COLOR:
        return push(new Uint8Array(value as number[]))
      default:
        for (const f of value as number[]) num(f, "f32")
    }
  }

  for (const el of dmx.elements) {
    num(el.attributes.length, "i32")
    for (const a of el.attributes) {
      index(a.name)
      push(new Uint8Array([a.type]))
      if (a.type > ARRAY) {
        const list = a.value as DmxValue[]
        num(list.length, "i32")
        for (const item of list) one(a.type - ARRAY, item, true)
      } else one(a.type, a.value, false)
    }
  }

  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

/** An attribute's value by name, or undefined. */
export function attr(el: DmxElement, name: string): DmxValue | undefined {
  return el.attributes.find((a) => a.name === name)?.value
}

/** Sets an attribute, adding it if the element doesn't have it. */
export function setAttr(el: DmxElement, name: string, type: number, value: DmxValue) {
  const a = el.attributes.find((x) => x.name === name)
  if (a) {
    a.type = type
    a.value = value
  } else el.attributes.push({ name, type, value })
}
