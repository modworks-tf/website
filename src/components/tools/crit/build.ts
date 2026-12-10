/**
 * The Crit Icon Maker's files. TF2 draws "CRITICAL HIT!!!" as the particle
 * system crit_text in particles/crit.pcf: one square SpriteCard sprite
 * (materials/effects/crit.vmt, 24 units across) that pops in at twice its
 * size, floats up, fades over the second half of its 2 seconds and dies.
 * Mini-crits are minicrit_text, the same at two thirds the size, tinted
 * yellow fading to red.
 *
 * A still picture only needs a new crit.vtf. A GIF becomes a sprite sheet:
 * its frames tiled in one texture, with a sheet resource that lists each
 * frame's place and how long it shows. The particle's renderer is set to
 * fit the sheet to the particle's life (animation_fit_lifetime), so the GIF
 * starts when the text appears and ends as it goes, and the life is set to
 * the GIF's length so it plays at its own speed. Anything beyond the
 * picture (size, timing, motion, mini-crits) is a change to crit.pcf,
 * which is read from the player's own game files.
 */

import { decodeGif, readGifInfo } from "@/lib/gif"
import { attr, AT, parseDmx, setAttr, writeDmx, type Dmx, type DmxElement } from "@/lib/source/dmx"
import { writeVpk } from "@/lib/source/vpk"
import { encodeSpriteVtf } from "@/lib/vtf"

export const PCF_PATH = "particles/crit.pcf"
export const VTF_PATH = "materials/effects/crit.vtf"
export const VMT_PATH = "materials/effects/crit.vmt"
export const VPK_NAME = "modworks_crit.vpk"

/** The game's own crit text: 2 seconds, radius 12 (mini-crits 8), rising 40 units. */
export const GAME = { seconds: 2, radius: 12, miniRadius: 8, rise: 40, popEnd: 0.2 }
/** A sheet is sampled 512 times over its length (SEQUENCE_SAMPLE_COUNT), so it holds no more frames than that. */
const SHEET_SAMPLES = 512
/** Frames kept from a GIF; longer ones lose every other frame, and so on, keeping their timing. */
export const MAX_FRAMES = 256
export const SECONDS = { min: 0.3, max: 10 }
export const SIZE = { min: 0.4, max: 3 }
/** The flags of the game's own crit.vtf (sRGB, no LOD, eight-bit alpha), plus clamping so sheet frames don't bleed at the edges. */
const FLAGS = 0x2000 | 0x0200 | 0x0040 | 0x0004 | 0x0008

export type Fit = "contain" | "cover"
export type Fade = "game" | "end" | "none"
export type Mini = "game" | "same" | "tinted"
export type Overrun = "stretch" | "loop"

export interface Look {
  fit: Fit
  /** Size against the game's text, 1 = the same 24 units. */
  size: number
  /** How long it shows; null follows the GIF (or the game's 2 seconds for a still picture). */
  seconds: number | null
  /** When the time shown isn't the GIF's length: play it slower or faster, or loop it. */
  overrun: Overrun
  fade: Fade
  rise: boolean
  mini: Mini
}

export const LOOK: Look = { fit: "contain", size: 1, seconds: null, overrun: "stretch", fade: "game", rise: true, mini: "game" }

/** The uploaded picture, tiled: one square cell per frame. */
export interface Atlas {
  width: number
  height: number
  cell: number
  rgba: Uint8Array
  cells: { x: number; y: number }[]
  /** Each frame's time in milliseconds; empty for a still picture. */
  delays: number[]
  /** The source's own size, for the page. */
  source: { width: number; height: number; frames: number }
}

export const animated = (atlas: Atlas) => atlas.delays.length > 1
export const gifSeconds = (atlas: Atlas) => atlas.delays.reduce((a, b) => a + b, 0) / 1000

/** How long the text shows with these settings. */
export function lifetime(atlas: Atlas, look: Look) {
  const s = look.seconds ?? (animated(atlas) ? gifSeconds(atlas) : GAME.seconds)
  return Math.min(SECONDS.max, Math.max(SECONDS.min, s))
}

/** Whether these settings change the particle, not just the picture. */
export function needsParticles(atlas: Atlas, look: Look) {
  return (
    animated(atlas) ||
    Math.abs(look.size - 1) > 1e-3 ||
    Math.abs(lifetime(atlas, look) - GAME.seconds) > 1e-3 ||
    look.fade !== "game" ||
    !look.rise ||
    look.mini !== "game"
  )
}

// ---------------------------------------------------------------------------
// The texture

/** Cell size and texture size: the biggest cell up to `max` that fits `n` cells in a texture of at most 2048 × 2048. */
export function planAtlas(n: number, max: number) {
  const sides = [64, 128, 256, 512, 1024, 2048]
  for (let cell = max; cell >= 32; cell = Math.floor(cell * 0.9)) {
    let best: { width: number; height: number; cols: number } | null = null
    for (const width of sides)
      for (const height of sides) {
        const cols = Math.floor(width / cell)
        const rows = Math.floor(height / cell)
        if (cols * rows < n) continue
        if (!best || width * height < best.width * best.height) best = { width, height, cols }
      }
    if (best) return { cell, ...best }
  }
  throw new Error("Too many frames")
}

/**
 * Draws an RGBA image into a square cell, whole (contain) or filling it
 * (cover), averaging when shrinking and blending when enlarging, colour
 * weighted by alpha so edges don't darken.
 */
export function drawCell(src: ArrayLike<number>, sw: number, sh: number, dst: Uint8Array, dstWidth: number, cx: number, cy: number, cell: number, fit: Fit) {
  const scale = fit === "contain" ? Math.min(cell / sw, cell / sh) : Math.max(cell / sw, cell / sh)
  const ox = (cell - sw * scale) / 2
  const oy = (cell - sh * scale) / 2
  const at = (x: number, y: number) => (Math.min(sh - 1, Math.max(0, y)) * sw + Math.min(sw - 1, Math.max(0, x))) * 4
  for (let y = 0; y < cell; y++) {
    const y0 = (y - oy) / scale
    const y1 = (y + 1 - oy) / scale
    if (y1 <= 0 || y0 >= sh) continue
    for (let x = 0; x < cell; x++) {
      const x0 = (x - ox) / scale
      const x1 = (x + 1 - ox) / scale
      if (x1 <= 0 || x0 >= sw) continue
      let r = 0, g = 0, b = 0, a = 0, n = 0
      if (scale >= 1) {
        // Enlarging: bilinear at the pixel's centre.
        const fx = (x0 + x1) / 2 - 0.5, fy = (y0 + y1) / 2 - 0.5
        const ix = Math.floor(fx), iy = Math.floor(fy)
        const tx = fx - ix, ty = fy - iy
        for (const [dx, dy, w] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
          const s = at(ix + dx, iy + dy)
          const wa = w * src[s + 3]
          r += src[s] * wa
          g += src[s + 1] * wa
          b += src[s + 2] * wa
          a += wa
          n += w
        }
      } else {
        // Shrinking: the average of the source pixels the cell pixel covers.
        const sx0 = Math.max(0, Math.floor(x0)), sx1 = Math.min(sw, Math.max(sx0 + 1, Math.round(x1)))
        const sy0 = Math.max(0, Math.floor(y0)), sy1 = Math.min(sh, Math.max(sy0 + 1, Math.round(y1)))
        for (let sy = sy0; sy < sy1; sy++)
          for (let sx = sx0; sx < sx1; sx++) {
            const s = (sy * sw + sx) * 4
            const wa = src[s + 3]
            r += src[s] * wa
            g += src[s + 1] * wa
            b += src[s + 2] * wa
            a += wa
            n++
          }
      }
      const o = ((cy + y) * dstWidth + cx + x) * 4
      if (a > 0) {
        dst[o] = Math.round(r / a)
        dst[o + 1] = Math.round(g / a)
        dst[o + 2] = Math.round(b / a)
      }
      dst[o + 3] = Math.round(a / n)
    }
  }
}

/**
 * Gives fully transparent pixels the colour of their visible neighbours, a
 * few pixels deep, so filtering and mipmaps don't pull dark fringes in.
 */
function bleed(rgba: Uint8Array, width: number, height: number, passes = 4) {
  let known = new Uint8Array(width * height)
  for (let i = 0; i < known.length; i++) known[i] = rgba[i * 4 + 3] > 0 ? 1 : 0
  for (let pass = 0; pass < passes; pass++) {
    const next = known.slice()
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (known[i]) continue
        let r = 0, g = 0, b = 0, n = 0
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          const j = ny * width + nx
          if (!known[j]) continue
          r += rgba[j * 4]
          g += rgba[j * 4 + 1]
          b += rgba[j * 4 + 2]
          n++
        }
        if (n) {
          rgba[i * 4] = r / n
          rgba[i * 4 + 1] = g / n
          rgba[i * 4 + 2] = b / n
          next[i] = 1
        }
      }
    known = next
  }
}

/** A still picture's texture: one cell of up to 512 pixels. */
export function atlasFromStill(rgba: ArrayLike<number>, width: number, height: number, fit: Fit): Atlas {
  const cell = 512
  const out = new Uint8Array(cell * cell * 4)
  drawCell(rgba, width, height, out, cell, 0, 0, cell, fit)
  bleed(out, cell, cell)
  return { width: cell, height: cell, cell, rgba: out, cells: [{ x: 0, y: 0 }], delays: [], source: { width, height, frames: 1 } }
}

/** A GIF's texture: its frames tiled, every frame up to MAX_FRAMES, each kept frame showing as long as the ones it stands for. */
export function atlasFromGif(bytes: Uint8Array, fit: Fit): Atlas {
  const info = readGifInfo(bytes)
  const total = info.delays.length
  const step = Math.ceil(total / MAX_FRAMES)
  const kept = Math.ceil(total / step)
  const plan = planAtlas(kept, kept === 1 ? 512 : 256)
  const out = new Uint8Array(plan.width * plan.height * 4)
  const cells: Atlas["cells"] = []
  const delays: number[] = []
  decodeGif(
    bytes,
    (rgba, index) => {
      const k = index / step
      const x = (k % plan.cols) * plan.cell
      const y = Math.floor(k / plan.cols) * plan.cell
      drawCell(rgba, info.width, info.height, out, plan.width, x, y, plan.cell, fit)
      cells.push({ x, y })
      let ms = 0
      for (let i = index; i < Math.min(total, index + step); i++) ms += info.delays[i]
      delays.push(ms)
    },
    (index) => index % step === 0
  )
  bleed(out, plan.width, plan.height)
  return {
    width: plan.width,
    height: plan.height,
    cell: plan.cell,
    rgba: out,
    cells,
    delays: delays.length > 1 ? delays : [],
    source: { width: info.width, height: info.height, frames: total },
  }
}

// ---------------------------------------------------------------------------
// Timing

/** One shown frame: its cell and its time in seconds. */
export interface Shown {
  cell: number
  seconds: number
}

/**
 * The frames as they play over the text's life: the GIF once, sped up or
 * slowed to fit (stretch), or at its own speed, repeated or cut short (loop).
 */
export function timeline(atlas: Atlas, look: Look): Shown[] {
  if (!animated(atlas)) return [{ cell: 0, seconds: lifetime(atlas, look) }]
  const life = lifetime(atlas, look)
  const gif = gifSeconds(atlas)
  const frames = atlas.delays.map((ms, cell) => ({ cell, seconds: ms / 1000 }))
  if (look.overrun === "stretch" || Math.abs(life - gif) < 1e-3) return frames.map((f) => ({ ...f, seconds: (f.seconds * life) / gif }))
  const out: Shown[] = []
  let t = 0
  for (let i = 0; t < life - 1e-4 && out.length < SHEET_SAMPLES; i++) {
    const f = frames[i % frames.length]
    const s = Math.min(f.seconds, life - t)
    out.push({ cell: f.cell, seconds: s })
    t += s
  }
  return out
}

/** Which cell shows at a point in the text's life, as the game picks it from 512 samples. */
export function cellAt(shown: Shown[], t: number, life: number) {
  const sample = Math.min(SHEET_SAMPLES - 1, Math.max(0, Math.floor((t / life) * SHEET_SAMPLES)))
  const at = (sample / SHEET_SAMPLES) * life
  let acc = 0
  for (const f of shown) {
    acc += f.seconds
    if (at < acc) return f.cell
  }
  return shown[shown.length - 1].cell
}

/**
 * The sheet resource: version 0 (one rectangle per frame), one sequence,
 * clamped (played once, not looped), each frame's time and rectangle in
 * texture coordinates, half a texel in from the cell's edges. Layout per
 * CSheet's reader in the Source SDK (particles.cpp).
 */
export function sheetBytes(atlas: Atlas, shown: Shown[]) {
  const out = new DataView(new ArrayBuffer(4 * 2 + 4 * 4 + shown.length * 4 * 5))
  let at = 0
  const i32 = (v: number) => (out.setInt32(at, v, true), (at += 4))
  const f32 = (v: number) => (out.setFloat32(at, v, true), (at += 4))
  i32(0) // version
  i32(1) // sequences
  i32(0) // sequence number
  i32(1) // clamp: play once
  i32(shown.length)
  f32(shown.reduce((n, f) => n + f.seconds, 0))
  for (const f of shown) {
    const c = atlas.cells[f.cell]
    f32(f.seconds)
    f32((c.x + 0.5) / atlas.width)
    f32((c.y + 0.5) / atlas.height)
    f32((c.x + atlas.cell - 0.5) / atlas.width)
    f32((c.y + atlas.cell - 0.5) / atlas.height)
  }
  return new Uint8Array(out.buffer)
}

// ---------------------------------------------------------------------------
// The particle

/** The fade over the text's life, as fractions of it: when fading out starts and ends, and to what. */
export function fadeTimes(fade: Fade, life: number) {
  if (fade === "none") return { start: 1, end: 1, alpha: 1 }
  if (fade === "end") return { start: Math.max(0, 1 - 0.3 / life), end: 1, alpha: 0 }
  return { start: 0.5, end: 1, alpha: 0 }
}

/** The game's pop-in, 0.4 seconds at 2 seconds of life, kept that long whatever the life. */
export const popEnd = (life: number) => Math.min(1, (GAME.popEnd * GAME.seconds) / life)
/** Upward pull that rises the same 40 units over any life. */
export const gravity = (life: number, rise: boolean) => (rise ? (2 * GAME.rise) / (life * life) : 0)

let guidCounter = 0
function newGuid() {
  const g = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(g)
  else for (let i = 0; i < 16; i++) g[i] = (Math.random() * 256) | 0
  g[15] = guidCounter++ & 255
  return g
}

function systemNamed(dmx: Dmx, name: string) {
  const el = dmx.elements.find((e) => e.type === "DmeParticleSystemDefinition" && e.name === name)
  if (!el) throw new Error(`crit.pcf has no ${name}; has TF2 changed it?`)
  return el
}

/**
 * The system's operator with this function, as its own copy: crit_text and
 * minicrit_text share most of theirs, so changing one in place would change
 * both.
 */
function own(dmx: Dmx, system: DmxElement, list: string, fn: string) {
  const ids = attr(system, list) as number[] | undefined
  const pos = ids?.findIndex((i) => attr(dmx.elements[i], "functionName") === fn) ?? -1
  if (!ids || pos < 0) return null
  const src = dmx.elements[ids[pos]]
  const copy: DmxElement = {
    type: src.type,
    name: src.name,
    guid: newGuid(),
    attributes: src.attributes.map((a) => ({ ...a, value: Array.isArray(a.value) ? [...a.value] : a.value })),
  }
  dmx.elements.push(copy)
  ids[pos] = dmx.elements.length - 1
  return copy
}

function drop(dmx: Dmx, system: DmxElement, list: string, fn: string) {
  const ids = attr(system, list) as number[] | undefined
  if (ids) setAttr(system, list, AT.ELEMENT + 14, ids.filter((i) => attr(dmx.elements[i], "functionName") !== fn))
}

function retime(dmx: Dmx, system: DmxElement, radius: number, life: number, look: Look, sheet: boolean) {
  const lifeOp = own(dmx, system, "initializers", "Lifetime Random")
  if (lifeOp) {
    setAttr(lifeOp, "lifetime_min", AT.FLOAT, life)
    setAttr(lifeOp, "lifetime_max", AT.FLOAT, life)
  }
  const radiusOp = own(dmx, system, "initializers", "Radius Random")
  if (radiusOp) {
    setAttr(radiusOp, "radius_min", AT.FLOAT, radius)
    setAttr(radiusOp, "radius_max", AT.FLOAT, radius)
  }
  const fadeOp = own(dmx, system, "operators", "Alpha Fade and Decay")
  if (fadeOp) {
    const f = fadeTimes(look.fade, life)
    setAttr(fadeOp, "start_fade_out_time", AT.FLOAT, f.start)
    setAttr(fadeOp, "end_fade_out_time", AT.FLOAT, f.end)
    setAttr(fadeOp, "end_alpha", AT.FLOAT, f.alpha)
  }
  const moveOp = own(dmx, system, "operators", "Movement Basic")
  if (moveOp) setAttr(moveOp, "gravity", AT.VECTOR3, [0, 0, gravity(life, look.rise)])
  const popOp = own(dmx, system, "operators", "Radius Scale")
  if (popOp) setAttr(popOp, "end_time", AT.FLOAT, popEnd(life))
  const render = own(dmx, system, "renderers", "render_animated_sprites")
  if (render) setAttr(render, "animation_fit_lifetime", AT.BOOL, sheet)
}

/** crit.pcf with crit_text (and minicrit_text, when it's to use the picture too) changed to these settings. */
export function patchParticles(pcf: Uint8Array, atlas: Atlas, look: Look) {
  const dmx = parseDmx(pcf)
  const life = lifetime(atlas, look)
  const sheet = animated(atlas)
  retime(dmx, systemNamed(dmx, "crit_text"), GAME.radius * look.size, life, look, sheet)
  if (look.mini !== "game") {
    const mini = systemNamed(dmx, "minicrit_text")
    setAttr(mini, "material", AT.STRING, "effects\\crit.vmt")
    retime(dmx, mini, GAME.miniRadius * look.size, life, look, sheet)
    if (look.mini === "same") {
      drop(dmx, mini, "initializers", "Color Random")
      drop(dmx, mini, "operators", "Color Fade")
    }
  }
  return writeDmx(dmx)
}

export function material(sheet: boolean) {
  return [
    `"SpriteCard"`,
    `{`,
    `\t"$basetexture"\t"effects/crit"`,
    `\t"$surfaceprop"\t"no_decal"`,
    `\t"$translucent"\t1`,
    `\t"$vertexcolor"\t1`,
    `\t"$vertexalpha"\t1`,
    // Frames shown as they are, not cross-faded into the next.
    ...(sheet ? [`\t"$blendframes"\t0`] : []),
    `}`,
    ``,
  ].join("\r\n")
}

export interface Built {
  vpk: Uint8Array
  files: { path: string; size: number }[]
}

/** The .vpk: the texture, its material, and crit.pcf when the settings need it (`pcf` is then the game's own). */
export function build(atlas: Atlas, look: Look, pcf: Uint8Array | null): Built {
  const sheet = animated(atlas)
  const vtf = encodeSpriteVtf({
    width: atlas.width,
    height: atlas.height,
    rgba: atlas.rgba,
    // Sheets past 512 × 512 compress, to stay a few megabytes.
    format: atlas.width * atlas.height > 512 * 512 ? "dxt5" : "bgra8888",
    flags: FLAGS,
    sheet: sheet ? sheetBytes(atlas, timeline(atlas, look)) : undefined,
  })
  const files: { path: string; data: Uint8Array }[] = [
    { path: VTF_PATH, data: vtf },
    { path: VMT_PATH, data: new TextEncoder().encode(material(sheet)) },
  ]
  if (needsParticles(atlas, look)) {
    if (!pcf) throw new Error("These settings need TF2's crit.pcf")
    files.push({ path: PCF_PATH, data: patchParticles(pcf, atlas, look) })
  }
  return { vpk: writeVpk(files), files: files.map((f) => ({ path: f.path, size: f.data.length })) }
}
