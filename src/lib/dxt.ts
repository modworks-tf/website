/**
 * DXT1 (BC1) and DXT5 (BC3) compression for textures too big to ship
 * uncompressed: each 4×4 block becomes two 565 colours along the block's
 * main colour axis (and, for DXT5, two alpha levels), 8 or 16 bytes in all.
 * DXT1 keeps one bit of alpha: a block with see-through pixels uses its
 * three-colour mode, the fourth "colour" being transparent. Not the best
 * encoder there is, but close to it for photos and drawings, and fast.
 * Decoders too, so a page can show what the game will.
 */

const to565 = (r: number, g: number, b: number) => ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)
const from565 = (c: number): [number, number, number] => {
  const r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]
}

export function encodeDxt5(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number) {
  const bw = Math.max(1, Math.ceil(width / 4))
  const bh = Math.max(1, Math.ceil(height / 4))
  const out = new Uint8Array(bw * bh * 16)
  const block = new Float32Array(16 * 4)
  let o = 0
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      // The block's pixels, edges repeated where the image is smaller than 4.
      for (let i = 0; i < 16; i++) {
        const x = Math.min(width - 1, bx * 4 + (i & 3))
        const y = Math.min(height - 1, by * 4 + (i >> 2))
        const s = (y * width + x) * 4
        block[i * 4] = rgba[s]
        block[i * 4 + 1] = rgba[s + 1]
        block[i * 4 + 2] = rgba[s + 2]
        block[i * 4 + 3] = rgba[s + 3]
      }
      alphaBlock(block, out, o)
      colorBlock(block, out, o + 8)
      o += 16
    }
  return out
}

/** DXT1, see-through below half alpha. */
export function encodeDxt1(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number) {
  const bw = Math.max(1, Math.ceil(width / 4))
  const bh = Math.max(1, Math.ceil(height / 4))
  const out = new Uint8Array(bw * bh * 8)
  const block = new Float32Array(16 * 4)
  let o = 0
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      for (let i = 0; i < 16; i++) {
        const x = Math.min(width - 1, bx * 4 + (i & 3))
        const y = Math.min(height - 1, by * 4 + (i >> 2))
        const s = (y * width + x) * 4
        block[i * 4] = rgba[s]
        block[i * 4 + 1] = rgba[s + 1]
        block[i * 4 + 2] = rgba[s + 2]
        block[i * 4 + 3] = rgba[s + 3] < 128 ? 0 : 255
      }
      colorBlock(block, out, o, true)
      o += 8
    }
  return out
}

/** Back to RGBA: DXT1 (8 bytes a block) or DXT5 (16). */
export function decodeDxt(data: Uint8Array, width: number, height: number, format: "dxt1" | "dxt5") {
  const out = new Uint8ClampedArray(width * height * 4)
  const bw = Math.max(1, Math.ceil(width / 4))
  const bh = Math.max(1, Math.ceil(height / 4))
  const step = format === "dxt1" ? 8 : 16
  const alpha = new Uint8Array(16)
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      let o = (by * bw + bx) * step
      if (format === "dxt5") {
        const a0 = data[o], a1 = data[o + 1]
        const levels = [a0, a1]
        if (a0 > a1) for (let k = 1; k < 7; k++) levels.push(Math.round(((7 - k) * a0 + k * a1) / 7))
        else {
          for (let k = 1; k < 5; k++) levels.push(Math.round(((5 - k) * a0 + k * a1) / 5))
          levels.push(0, 255)
        }
        let bits = 0n
        for (let k = 0; k < 6; k++) bits |= BigInt(data[o + 2 + k]) << BigInt(k * 8)
        for (let i = 0; i < 16; i++) alpha[i] = levels[Number((bits >> BigInt(i * 3)) & 7n)]
        o += 8
      } else alpha.fill(255)
      const c0 = data[o] | (data[o + 1] << 8)
      const c1 = data[o + 2] | (data[o + 3] << 8)
      const p0 = from565(c0), p1 = from565(c1)
      const four = format === "dxt5" || c0 > c1
      const palette = four
        ? [p0, p1, p0.map((v, k) => (2 * v + p1[k]) / 3), p0.map((v, k) => (v + 2 * p1[k]) / 3)]
        : [p0, p1, p0.map((v, k) => (v + p1[k]) / 2), [0, 0, 0]]
      const bits = (data[o + 4] | (data[o + 5] << 8) | (data[o + 6] << 16) | (data[o + 7] << 24)) >>> 0
      for (let i = 0; i < 16; i++) {
        const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2)
        if (x >= width || y >= height) continue
        const k = (bits >>> (i * 2)) & 3
        const d = (y * width + x) * 4
        out[d] = palette[k][0]
        out[d + 1] = palette[k][1]
        out[d + 2] = palette[k][2]
        out[d + 3] = !four && k === 3 ? 0 : alpha[i]
      }
    }
  return out
}

function alphaBlock(block: Float32Array, out: Uint8Array, o: number) {
  let lo = 255, hi = 0
  for (let i = 0; i < 16; i++) {
    const a = block[i * 4 + 3]
    if (a < lo) lo = a
    if (a > hi) hi = a
  }
  // Eight-level mode (a0 > a1): a0, a1 and six steps between.
  const a0 = hi, a1 = lo
  out[o] = a0
  out[o + 1] = a1
  const levels = [a0, a1]
  for (let k = 1; k < 7; k++) levels.push(((7 - k) * a0 + k * a1) / 7)
  let bits = 0n
  for (let i = 0; i < 16; i++) {
    const a = block[i * 4 + 3]
    let best = 0, err = Infinity
    if (a0 !== a1)
      for (let k = 0; k < 8; k++) {
        const e = Math.abs(levels[k] - a)
        if (e < err) (err = e), (best = k)
      }
    bits |= BigInt(best) << BigInt(i * 3)
  }
  for (let k = 0; k < 6; k++) out[o + 2 + k] = Number((bits >> BigInt(k * 8)) & 0xffn)
}

function colorBlock(block: Float32Array, out: Uint8Array, o: number, oneBitAlpha = false) {
  // Fit the colours that show: fully transparent pixels can be anything.
  const idx: number[] = []
  for (let i = 0; i < 16; i++) if (block[i * 4 + 3] > 0) idx.push(i)
  // DXT1 with see-through pixels: three colours (c0 <= c1) and index 3 for transparent.
  const holes = oneBitAlpha && idx.length < 16
  if (holes && !idx.length) {
    out.fill(0, o, o + 4)
    out.fill(255, o + 4, o + 8)
    return
  }
  if (!idx.length) for (let i = 0; i < 16; i++) idx.push(i)

  let mr = 0, mg = 0, mb = 0
  for (const i of idx) (mr += block[i * 4]), (mg += block[i * 4 + 1]), (mb += block[i * 4 + 2])
  mr /= idx.length
  mg /= idx.length
  mb /= idx.length
  // The main axis of the colours (covariance, by power iteration).
  let crr = 0, cgg = 0, cbb = 0, crg = 0, crb = 0, cgb = 0
  for (const i of idx) {
    const r = block[i * 4] - mr, g = block[i * 4 + 1] - mg, b = block[i * 4 + 2] - mb
    crr += r * r
    cgg += g * g
    cbb += b * b
    crg += r * g
    crb += r * b
    cgb += g * b
  }
  let ax = 1, ay = 1, az = 1
  for (let k = 0; k < 6; k++) {
    const x = crr * ax + crg * ay + crb * az
    const y = crg * ax + cgg * ay + cgb * az
    const z = crb * ax + cgb * ay + cbb * az
    const n = Math.hypot(x, y, z)
    if (n < 1e-6) break
    ax = x / n
    ay = y / n
    az = z / n
  }
  let lo = Infinity, hi = -Infinity
  for (const i of idx) {
    const t = (block[i * 4] - mr) * ax + (block[i * 4 + 1] - mg) * ay + (block[i * 4 + 2] - mb) * az
    if (t < lo) lo = t
    if (t > hi) hi = t
  }
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  let c0 = to565(clamp(mr + ax * hi), clamp(mg + ay * hi), clamp(mb + az * hi))
  let c1 = to565(clamp(mr + ax * lo), clamp(mg + ay * lo), clamp(mb + az * lo))
  if (holes ? c0 > c1 : c0 < c1) [c0, c1] = [c1, c0]
  out[o] = c0 & 255
  out[o + 1] = c0 >> 8
  out[o + 2] = c1 & 255
  out[o + 3] = c1 >> 8
  if (c0 === c1 && !holes) {
    out.fill(0, o + 4, o + 8) // all indices 0: the one colour
    return
  }
  const p0 = from565(c0), p1 = from565(c1)
  const palette = holes
    ? [p0, p1, p0.map((v, k) => (v + p1[k]) / 2)]
    : [p0, p1, p0.map((v, k) => (2 * v + p1[k]) / 3), p0.map((v, k) => (v + 2 * p1[k]) / 3)]
  let bits = 0
  for (let i = 0; i < 16; i++) {
    if (holes && block[i * 4 + 3] === 0) {
      bits |= 3 << (i * 2)
      continue
    }
    let best = 0, err = Infinity
    for (let k = 0; k < palette.length; k++) {
      const dr = palette[k][0] - block[i * 4], dg = palette[k][1] - block[i * 4 + 1], db = palette[k][2] - block[i * 4 + 2]
      const e = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11
      if (e < err) (err = e), (best = k)
    }
    bits |= best << (i * 2)
  }
  out[o + 4] = bits & 255
  out[o + 5] = (bits >>> 8) & 255
  out[o + 6] = (bits >>> 16) & 255
  out[o + 7] = (bits >>> 24) & 255
}
