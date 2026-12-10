/**
 * Reads GIFs frame by frame, with each frame's delay, composed the way
 * browsers show them (disposal, transparency, interlacing). Our own reader
 * rather than the browser's ImageDecoder, which Safari and older Firefox
 * lack. Layout per the GIF89a specification.
 */

export interface GifInfo {
  width: number
  height: number
  /** Each frame's delay in milliseconds, as browsers play it. */
  delays: number[]
}

/** A frame's image and where it goes on the canvas. */
interface Block {
  left: number
  top: number
  width: number
  height: number
  interlaced: boolean
  palette: Uint8Array
  minCode: number
  data: Uint8Array
  delay: number
  disposal: number
  transparent: number
}

export class GifError extends Error {}

export function isGif(bytes: Uint8Array) {
  return bytes.length > 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
}

/** Browsers play delays of 0 or 10 ms as 100 ms, so GIFs made for them expect it. */
const playedDelay = (centiseconds: number) => (centiseconds <= 1 ? 100 : centiseconds * 10)

function parse(bytes: Uint8Array) {
  if (!isGif(bytes)) throw new GifError("That isn't a GIF.")
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = v.getUint16(6, true)
  const height = v.getUint16(8, true)
  const packed = bytes[10]
  let at = 13
  let global: Uint8Array = new Uint8Array(0)
  if (packed & 0x80) {
    const n = 3 << ((packed & 7) + 1)
    global = bytes.subarray(at, at + n)
    at += n
  }
  /** Joins a run of sub-blocks; `keep` false only steps over them. */
  const subBlocks = (keep: boolean) => {
    const parts: Uint8Array[] = []
    let total = 0
    while (at < bytes.length) {
      const n = bytes[at++]
      if (!n) break
      if (keep) parts.push(bytes.subarray(at, at + n))
      total += n
      at += n
    }
    if (!keep) return null
    const out = new Uint8Array(total)
    let o = 0
    for (const p of parts) {
      out.set(p, o)
      o += p.length
    }
    return out
  }

  const blocks: Block[] = []
  let gce = { delay: 0, disposal: 0, transparent: -1 }
  while (at < bytes.length) {
    const kind = bytes[at++]
    if (kind === 0x3b) break
    if (kind === 0x21) {
      const label = bytes[at++]
      if (label === 0xf9 && bytes[at] >= 4) {
        const p = bytes[at + 1]
        gce = {
          delay: v.getUint16(at + 2, true),
          disposal: (p >> 2) & 7,
          transparent: p & 1 ? bytes[at + 4] : -1,
        }
      }
      subBlocks(false)
    } else if (kind === 0x2c) {
      if (at + 9 > bytes.length) break
      const left = v.getUint16(at, true)
      const top = v.getUint16(at + 2, true)
      const w = v.getUint16(at + 4, true)
      const h = v.getUint16(at + 6, true)
      const p = bytes[at + 8]
      at += 9
      let palette = global
      if (p & 0x80) {
        const n = 3 << ((p & 7) + 1)
        palette = bytes.subarray(at, at + n)
        at += n
      }
      const minCode = bytes[at++]
      const data = subBlocks(true)!
      blocks.push({ left, top, width: w, height: h, interlaced: !!(p & 0x40), palette, minCode, data, ...gce })
      gce = { delay: 0, disposal: 0, transparent: -1 }
    } else break // a broken file: keep the frames read so far
  }
  if (!blocks.length || !width || !height) throw new GifError("That GIF has no frames.")
  return { width, height, blocks }
}

/** Size and timing without decoding any pixels. */
export function readGifInfo(bytes: Uint8Array): GifInfo {
  const { width, height, blocks } = parse(bytes)
  return { width, height, delays: blocks.map((b) => playedDelay(b.delay)) }
}

/** Decompresses one frame's LZW data into palette indices. */
function lzw(minCode: number, data: Uint8Array, count: number) {
  const out = new Uint8Array(count)
  const clear = 1 << minCode
  const end = clear + 1
  const prefix = new Int16Array(4096)
  const suffix = new Uint8Array(4096)
  const stack = new Uint8Array(4097)
  let size = minCode + 1
  let mask = (1 << size) - 1
  let next = clear + 2
  let old = -1
  let first = 0
  let bits = 0
  let datum = 0
  let o = 0
  for (let i = 0; i < clear; i++) suffix[i] = i
  for (let i = 0; i < data.length && o < count; ) {
    while (bits < size && i < data.length) {
      datum |= data[i++] << bits
      bits += 8
    }
    if (bits < size) break
    let code = datum & mask
    datum >>>= size
    bits -= size
    if (code === clear) {
      size = minCode + 1
      mask = (1 << size) - 1
      next = clear + 2
      old = -1
      continue
    }
    if (code === end) break
    if (old === -1) {
      out[o++] = suffix[code]
      old = first = code
      continue
    }
    const inCode = code
    let top = 0
    if (code >= next) {
      stack[top++] = first
      code = old
    }
    while (code > clear) {
      stack[top++] = suffix[code]
      code = prefix[code]
    }
    first = suffix[code]
    stack[top++] = first
    if (next < 4096) {
      prefix[next] = old
      suffix[next] = first
      next++
      if ((next & mask) === 0 && next < 4096) {
        size++
        mask = (1 << size) - 1
      }
    }
    old = inCode
    while (top > 0 && o < count) out[o++] = stack[--top]
  }
  return out
}

/** Row order of an interlaced image: every 8th from 0, every 8th from 4, every 4th from 2, every 2nd from 1. */
function rowOrder(height: number, interlaced: boolean) {
  if (!interlaced) return Array.from({ length: height }, (_, i) => i)
  const rows: number[] = []
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = start; y < height; y += step) rows.push(y)
  return rows
}

/**
 * Calls `onFrame` with each whole frame as RGBA (the same buffer every time:
 * copy or draw it before returning) and its delay in milliseconds.
 * `keep` picks which frames are wanted; the rest are still composed, since
 * later frames build on them, but not handed over.
 */
export function decodeGif(bytes: Uint8Array, onFrame: (rgba: Uint8ClampedArray<ArrayBuffer>, index: number, delay: number) => void, keep: (index: number) => boolean = () => true) {
  const { width, height, blocks } = parse(bytes)
  const canvas = new Uint8ClampedArray(width * height * 4)
  let saved: Uint8ClampedArray | null = null
  blocks.forEach((b, index) => {
    if (b.disposal === 3) saved = canvas.slice()
    const pixels = lzw(b.minCode, b.data, b.width * b.height)
    const rows = rowOrder(b.height, b.interlaced)
    const colors = b.palette.length / 3
    for (let r = 0; r < b.height; r++) {
      const y = b.top + rows[r]
      if (y >= height) continue
      for (let x = 0; x < b.width; x++) {
        const cx = b.left + x
        if (cx >= width) continue
        const c = pixels[r * b.width + x]
        if (c === b.transparent || c >= colors) continue
        const o = (y * width + cx) * 4
        canvas[o] = b.palette[c * 3]
        canvas[o + 1] = b.palette[c * 3 + 1]
        canvas[o + 2] = b.palette[c * 3 + 2]
        canvas[o + 3] = 255
      }
    }
    if (keep(index)) onFrame(canvas, index, playedDelay(b.delay))
    if (b.disposal === 2) {
      for (let y = b.top; y < Math.min(height, b.top + b.height); y++)
        canvas.fill(0, (y * width + b.left) * 4, (y * width + Math.min(width, b.left + b.width)) * 4)
    } else if (b.disposal === 3 && saved) canvas.set(saved)
  })
  return { width, height }
}
