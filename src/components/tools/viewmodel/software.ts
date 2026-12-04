/**
 * The preview without a GPU: the same projection and lighting as the WebGL
 * renderer, rasterised in JavaScript into a 2D canvas, for browsers where
 * WebGL 2 is off (hardware acceleration disabled, a blocklisted driver).
 * It draws at a reduced size and lets CSS scale it up, so it keeps pace.
 */

import type { LoadedModel } from "@/lib/source/viewmodel"
import type { PreviewRenderer, DrawItem } from "./renderer"

/** About 640 × 360: enough to judge a position, light enough to animate. */
const MAX_PIXELS = 640 * 360
const NEAR = 1
const KEY = (() => {
  const v = [-0.35, -0.45, 0.82]
  const n = Math.hypot(v[0], v[1], v[2])
  return [v[0] / n, v[1] / n, v[2] / n]
})()

export class SoftwareRenderer implements PreviewRenderer {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private image: ImageData | null = null
  private depth = new Float32Array(0)

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("This browser can't draw on a canvas")
    this.canvas = canvas
    this.ctx = ctx
  }

  draw(items: DrawItem[], hfov: number) {
    const { canvas, ctx } = this
    const cw = Math.max(1, canvas.clientWidth)
    const ch = Math.max(1, canvas.clientHeight)
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (cw * ch)))
    const W = Math.max(1, Math.round(cw * scale))
    const H = Math.max(1, Math.round(ch * scale))
    if (canvas.width !== W || canvas.height !== H || !this.image) {
      canvas.width = W
      canvas.height = H
      this.image = ctx.createImageData(W, H)
      this.depth = new Float32Array(W * H)
    }
    const px = this.image.data
    px.fill(0)
    this.depth.fill(Infinity)
    const tanX = Math.tan((hfov * Math.PI) / 360)
    const tanY = tanX / (W / H)

    for (const { model, positions, normals } of items) {
      const n = positions.length / 3
      // Per vertex: screen position, 1/depth, and light.
      const sx = new Float32Array(n)
      const sy = new Float32Array(n)
      const iz = new Float32Array(n)
      const light = new Float32Array(n)
      for (let v = 0; v < n; v++) {
        const x = positions[v * 3]
        const y = positions[v * 3 + 1]
        const z = positions[v * 3 + 2]
        iz[v] = x > NEAR ? 1 / x : 0
        sx[v] = (1 - y / (x * tanX)) * 0.5 * W
        sy[v] = (1 - z / (x * tanY)) * 0.5 * H
        const nx = normals[v * 3], ny = normals[v * 3 + 1], nz = normals[v * 3 + 2]
        const len = Math.hypot(nx, ny, nz) || 1
        const d = ((nx * KEY[0] + ny * KEY[1] + nz * KEY[2]) / len) * 0.5 + 0.5
        light[v] = 0.32 + 0.95 * d * d
      }
      for (const part of model.geo.parts) {
        const material = model.materials[part.material]
        if (material?.translucent || material?.hidden) continue
        this.part(model, part.indices, material?.image ?? null, material?.alphatest ?? false, sx, sy, iz, light, W, H)
      }
    }
    ctx.putImageData(this.image, 0, 0)
  }

  private part(
    model: LoadedModel,
    indices: Uint32Array,
    tex: { width: number; height: number; rgba: Uint8Array } | null,
    alphaTest: boolean,
    sx: Float32Array,
    sy: Float32Array,
    iz: Float32Array,
    light: Float32Array,
    W: number,
    H: number
  ) {
    const px = this.image!.data
    const depth = this.depth
    const uvs = model.geo.uvs
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t], b = indices[t + 1], c = indices[t + 2]
      if (!iz[a] || !iz[b] || !iz[c]) continue
      const ax = sx[a], ay = sy[a], bx = sx[b], by = sy[b], cx = sx[c], cy = sy[c]
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
      if (Math.abs(area) < 1e-6) continue
      const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
      const maxX = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)))
      const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)))
      const maxY = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)))
      if (minX > maxX || minY > maxY) continue
      const inv = 1 / area
      // Attributes over depth, for perspective-correct texturing.
      const za = iz[a], zb = iz[b], zc = iz[c]
      const ua = uvs[a * 2] * za, ub = uvs[b * 2] * zb, uc = uvs[c * 2] * zc
      const va = uvs[a * 2 + 1] * za, vb = uvs[b * 2 + 1] * zb, vc = uvs[c * 2 + 1] * zc
      const la = light[a], lb = light[b], lc = light[c]
      for (let y = minY; y <= maxY; y++) {
        const py = y + 0.5
        // This row's span: where the triangle's edges cross it. Only those
        // pixels are visited, so a sliver near the eye that projects across
        // the whole screen costs a line, not the screen.
        let left = Infinity
        let right = -Infinity
        for (let e = 0; e < 3; e++) {
          const x0 = e === 0 ? ax : e === 1 ? bx : cx
          const y0 = e === 0 ? ay : e === 1 ? by : cy
          const x1 = e === 0 ? bx : e === 1 ? cx : ax
          const y1 = e === 0 ? by : e === 1 ? cy : ay
          if ((py < y0 && py < y1) || (py > y0 && py > y1) || y0 === y1) continue
          const xc = x0 + ((py - y0) / (y1 - y0)) * (x1 - x0)
          if (xc < left) left = xc
          if (xc > right) right = xc
        }
        if (left > right) continue
        const from = Math.max(minX, Math.floor(left))
        const to = Math.min(maxX, Math.ceil(right))
        for (let x = from; x <= to; x++) {
          const pxx = x + 0.5
          const w0 = ((bx - pxx) * (cy - py) - (by - py) * (cx - pxx)) * inv
          const w1 = ((cx - pxx) * (ay - py) - (cy - py) * (ax - pxx)) * inv
          const w2 = 1 - w0 - w1
          if (w0 < 0 || w1 < 0 || w2 < 0) continue
          const z = w0 * za + w1 * zb + w2 * zc
          const i = y * W + x
          const d = 1 / z
          if (d >= depth[i]) continue
          let r = 180, g = 180, bl = 180
          if (tex) {
            let u = (w0 * ua + w1 * ub + w2 * uc) * d
            let v = (w0 * va + w1 * vb + w2 * vc) * d
            u -= Math.floor(u)
            v -= Math.floor(v)
            const o = ((Math.min(tex.height - 1, (v * tex.height) | 0) * tex.width + Math.min(tex.width - 1, (u * tex.width) | 0)) * 4)
            if (alphaTest && tex.rgba[o + 3] < 128) continue
            r = tex.rgba[o]
            g = tex.rgba[o + 1]
            bl = tex.rgba[o + 2]
          }
          const l = w0 * la + w1 * lb + w2 * lc
          depth[i] = d
          const o = i * 4
          px[o] = r * l
          px[o + 1] = g * l
          px[o + 2] = bl * l
          px[o + 3] = 255
        }
      }
    }
  }

  dispose() {}
}
