/**
 * Reads a VTF texture's biggest mipmap that's no bigger than `maxSide` into
 * RGBA pixels. Handles the formats TF2's model textures use: DXT1/3/5 and
 * the plain 8-bit-per-channel ones. Layout per VTFLib's SVTFHeader (7.0–7.5).
 */

export interface DecodedTexture {
  width: number
  height: number
  rgba: Uint8Array
}

const F = {
  RGBA8888: 0,
  ABGR8888: 1,
  RGB888: 2,
  BGR888: 3,
  RGB565: 4,
  I8: 5,
  IA88: 6,
  A8: 8,
  ARGB8888: 11,
  BGRA8888: 12,
  DXT1: 13,
  DXT3: 14,
  DXT5: 15,
  BGRX8888: 16,
  BGR565: 17,
  DXT1_ONEBITALPHA: 20,
} as const

function sizeOf(format: number, w: number, h: number) {
  const blocks = Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4))
  switch (format) {
    case F.DXT1:
    case F.DXT1_ONEBITALPHA:
      return blocks * 8
    case F.DXT3:
    case F.DXT5:
      return blocks * 16
    case F.RGBA8888:
    case F.ABGR8888:
    case F.ARGB8888:
    case F.BGRA8888:
    case F.BGRX8888:
      return w * h * 4
    case F.RGB888:
    case F.BGR888:
      return w * h * 3
    case F.RGB565:
    case F.BGR565:
    case F.IA88:
      return w * h * 2
    case F.I8:
    case F.A8:
      return w * h
    default:
      return -1
  }
}

export function decodeVtf(bytes: Uint8Array, maxSide = 1024): DecodedTexture | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (v.getUint32(0, true) !== 0x00465456) return null
  const minor = v.getUint32(8, true)
  const headerSize = v.getUint32(12, true)
  const width = v.getUint16(16, true)
  const height = v.getUint16(18, true)
  const flags = v.getUint32(20, true)
  const frames = Math.max(1, v.getUint16(24, true))
  const format = v.getInt32(52, true)
  const mipCount = v.getUint8(56)
  const lowFormat = v.getInt32(57, true)
  const lowW = v.getUint8(61)
  const lowH = v.getUint8(62)
  const depth = minor >= 2 ? Math.max(1, v.getUint16(63, true)) : 1
  const faces = flags & 0x4000 ? (minor < 5 ? 7 : 6) : 1
  if (sizeOf(format, 4, 4) < 0) return null

  let dataStart = -1
  if (minor >= 3) {
    const numResources = v.getUint32(68, true)
    for (let i = 0; i < numResources; i++) {
      const at = 80 + i * 8
      const tag = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)
      if (tag === 0x30) dataStart = v.getUint32(at + 4, true)
    }
  }
  if (dataStart < 0) dataStart = headerSize + (lowFormat >= 0 ? sizeOf(lowFormat, lowW, lowH) : 0)

  // Mipmaps run smallest first; pick the biggest that fits.
  let mip = 0
  while (mip < mipCount - 1 && Math.max(width >> mip, height >> mip) > maxSide) mip++
  let offset = dataStart
  for (let m = mipCount - 1; m > mip; m--) {
    offset += sizeOf(format, Math.max(1, width >> m), Math.max(1, height >> m)) * frames * faces * Math.max(1, depth >> m)
  }
  const w = Math.max(1, width >> mip)
  const h = Math.max(1, height >> mip)
  const size = sizeOf(format, w, h)
  if (offset + size > bytes.length) return null
  const src = bytes.subarray(offset, offset + size)
  const rgba = new Uint8Array(w * h * 4)

  if (format === F.DXT1 || format === F.DXT1_ONEBITALPHA || format === F.DXT3 || format === F.DXT5) {
    decodeDxt(src, w, h, format, rgba)
  } else {
    const n = w * h
    for (let i = 0; i < n; i++) {
      const o = i * 4
      switch (format) {
        case F.RGBA8888:
          rgba.set(src.subarray(i * 4, i * 4 + 4), o)
          break
        case F.ABGR8888:
          rgba[o] = src[i * 4 + 3]; rgba[o + 1] = src[i * 4 + 2]; rgba[o + 2] = src[i * 4 + 1]; rgba[o + 3] = src[i * 4]
          break
        case F.ARGB8888:
          rgba[o] = src[i * 4 + 1]; rgba[o + 1] = src[i * 4 + 2]; rgba[o + 2] = src[i * 4 + 3]; rgba[o + 3] = src[i * 4]
          break
        case F.BGRA8888:
          rgba[o] = src[i * 4 + 2]; rgba[o + 1] = src[i * 4 + 1]; rgba[o + 2] = src[i * 4]; rgba[o + 3] = src[i * 4 + 3]
          break
        case F.BGRX8888:
          rgba[o] = src[i * 4 + 2]; rgba[o + 1] = src[i * 4 + 1]; rgba[o + 2] = src[i * 4]; rgba[o + 3] = 255
          break
        case F.RGB888:
          rgba[o] = src[i * 3]; rgba[o + 1] = src[i * 3 + 1]; rgba[o + 2] = src[i * 3 + 2]; rgba[o + 3] = 255
          break
        case F.BGR888:
          rgba[o] = src[i * 3 + 2]; rgba[o + 1] = src[i * 3 + 1]; rgba[o + 2] = src[i * 3]; rgba[o + 3] = 255
          break
        case F.RGB565:
        case F.BGR565: {
          const c = src[i * 2] | (src[i * 2 + 1] << 8)
          const r = ((c >> 11) & 31) * 255 / 31, g = ((c >> 5) & 63) * 255 / 63, b = (c & 31) * 255 / 31
          rgba[o] = format === F.RGB565 ? r : b; rgba[o + 1] = g; rgba[o + 2] = format === F.RGB565 ? b : r; rgba[o + 3] = 255
          break
        }
        case F.I8:
          rgba[o] = rgba[o + 1] = rgba[o + 2] = src[i]; rgba[o + 3] = 255
          break
        case F.IA88:
          rgba[o] = rgba[o + 1] = rgba[o + 2] = src[i * 2]; rgba[o + 3] = src[i * 2 + 1]
          break
        case F.A8:
          rgba[o] = rgba[o + 1] = rgba[o + 2] = 255; rgba[o + 3] = src[i]
          break
      }
    }
  }
  return { width: w, height: h, rgba }
}

function decodeDxt(src: Uint8Array, w: number, h: number, format: number, out: Uint8Array) {
  const bw = Math.max(1, Math.ceil(w / 4))
  const bh = Math.max(1, Math.ceil(h / 4))
  const blockSize = format === F.DXT1 || format === F.DXT1_ONEBITALPHA ? 8 : 16
  const colors = new Uint8Array(16)
  const alphas = new Uint8Array(8)
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const at = (by * bw + bx) * blockSize
      const colorAt = blockSize === 16 ? at + 8 : at
      const c0 = src[colorAt] | (src[colorAt + 1] << 8)
      const c1 = src[colorAt + 2] | (src[colorAt + 3] << 8)
      const rgb = (c: number, o: number) => {
        colors[o] = (((c >> 11) & 31) * 527 + 23) >> 6
        colors[o + 1] = (((c >> 5) & 63) * 259 + 33) >> 6
        colors[o + 2] = ((c & 31) * 527 + 23) >> 6
        colors[o + 3] = 255
      }
      rgb(c0, 0)
      rgb(c1, 4)
      if (c0 > c1 || blockSize === 16) {
        for (let k = 0; k < 3; k++) {
          colors[8 + k] = (2 * colors[k] + colors[4 + k]) / 3
          colors[12 + k] = (colors[k] + 2 * colors[4 + k]) / 3
        }
        colors[11] = colors[15] = 255
      } else {
        for (let k = 0; k < 3; k++) colors[8 + k] = (colors[k] + colors[4 + k]) / 2
        colors[11] = 255
        colors[12] = colors[13] = colors[14] = colors[15] = 0
      }
      if (format === F.DXT5) {
        const a0 = src[at], a1 = src[at + 1]
        alphas[0] = a0
        alphas[1] = a1
        if (a0 > a1) for (let k = 1; k < 7; k++) alphas[k + 1] = ((7 - k) * a0 + k * a1) / 7
        else {
          for (let k = 1; k < 5; k++) alphas[k + 1] = ((5 - k) * a0 + k * a1) / 5
          alphas[6] = 0
          alphas[7] = 255
        }
      }
      const bits = src[colorAt + 4] | (src[colorAt + 5] << 8) | (src[colorAt + 6] << 16) | (src[colorAt + 7] * 0x1000000)
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px
          const y = by * 4 + py
          if (x >= w || y >= h) continue
          const i = py * 4 + px
          const ci = Math.floor(bits / 2 ** (i * 2)) & 3
          const o = (y * w + x) * 4
          out[o] = colors[ci * 4]
          out[o + 1] = colors[ci * 4 + 1]
          out[o + 2] = colors[ci * 4 + 2]
          out[o + 3] = colors[ci * 4 + 3]
          if (format === F.DXT3) {
            const nib = (src[at + (i >> 1)] >> ((i & 1) * 4)) & 15
            out[o + 3] = nib * 17
          } else if (format === F.DXT5) {
            const bit = i * 3
            const byte = at + 2 + (bit >> 3)
            const word = src[byte] | (src[byte + 1] << 8)
            out[o + 3] = alphas[(word >> (bit & 7)) & 7]
          }
        }
      }
    }
  }
}
