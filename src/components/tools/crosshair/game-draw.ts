/**
 * How TF2 draws a crosshair, from the game's client code (Source SDK 2013,
 * src/game/client/tf/tf_hud_crosshair.cpp and hud_crosshair.cpp), so the
 * preview can show one at the size it really is on screen.
 *
 * With cl_crosshair_file (CHudTFCrosshair::Paint) the texture's own size is
 * ignored: the game takes 32 × cl_crosshair_scale / 32, rounds it, and draws
 * the whole texture from that far left of the middle to that far right, so
 * it's a square twice that on a side (64 × 64 at the default 32), whatever
 * the texture's size or shape.
 *
 * From a weapon script (CHudCrosshair::Paint) the size is the script's
 * width and height × cl_crosshair_scale / 32, each rounded, with its top
 * left corner half that (in whole pixels) up and left of the middle, and
 * texture coordinates pulled in half a texel at each edge.
 *
 * Either way the colour is cl_crosshair_red, green and blue with 255 alpha,
 * and our textures are point sampled.
 */

export type DrawPath = "file" | "script"

export interface Placement {
  /** The top left corner, relative to the screen's middle pixel. */
  x: number
  y: number
  /** The size drawn, in screen pixels. */
  w: number
  h: number
  /** The texture coordinates at the left, top, right and bottom edges. */
  u0: number
  v0: number
  u1: number
  v1: number
}

/** C's (int)(f + 0.5f): rounds halves up for positives, truncates toward zero. */
const roundInt = (f: number) => Math.trunc(f + 0.5)

export function placement(path: DrawPath, scale: number, texW: number, texH: number): Placement {
  const player = scale / 32
  if (path === "file") {
    const halfW = roundInt(player * 32)
    const halfH = roundInt(player * 32)
    return { x: -halfW, y: -halfH, w: 2 * halfW, h: 2 * halfH, u0: 0, v0: 0, u1: 1, v1: 1 }
  }
  const w = roundInt(player * texW)
  const h = roundInt(player * texH)
  return {
    x: -Math.trunc(w / 2),
    y: -Math.trunc(h / 2),
    w,
    h,
    u0: 0.5 / texW,
    v0: 0.5 / texH,
    u1: (texW - 0.5) / texW,
    v1: (texH - 0.5) / texH,
  }
}

/**
 * The crosshair as the game would draw it into a `screenW` × `screenH` view,
 * its middle at the view's middle: an image of the part that lands on screen
 * and where it goes, or null when none does. Point sampled at each pixel's
 * centre, as the GPU does.
 */
export function render(
  pixels: Uint8ClampedArray,
  texW: number,
  texH: number,
  place: Placement,
  screenW: number,
  screenH: number
): { image: ImageData; x: number; y: number } | null {
  const cx = Math.trunc(screenW / 2)
  const cy = Math.trunc(screenH / 2)
  const left = cx + place.x
  const top = cy + place.y
  const x0 = Math.max(0, left)
  const y0 = Math.max(0, top)
  const x1 = Math.min(screenW, left + place.w)
  const y1 = Math.min(screenH, top + place.h)
  if (x1 <= x0 || y1 <= y0 || place.w <= 0 || place.h <= 0) return null
  const out = new ImageData(x1 - x0, y1 - y0)
  const texel = (t: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(t * size)))
  const columns = new Int32Array(x1 - x0)
  for (let x = x0; x < x1; x++) {
    const u = place.u0 + ((x - left + 0.5) / place.w) * (place.u1 - place.u0)
    columns[x - x0] = texel(u, texW)
  }
  let o = 0
  for (let y = y0; y < y1; y++) {
    const v = place.v0 + ((y - top + 0.5) / place.h) * (place.v1 - place.v0)
    const row = texel(v, texH) * texW
    for (let i = 0; i < columns.length; i++, o += 4) {
      const s = (row + columns[i]) * 4
      out.data[o] = pixels[s]
      out.data[o + 1] = pixels[s + 1]
      out.data[o + 2] = pixels[s + 2]
      out.data[o + 3] = pixels[s + 3]
    }
  }
  return { image: out, x: x0, y: y0 }
}
