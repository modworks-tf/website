/**
 * The Spray Maker's texture. A TF2 spray is one VTF, at most 512 KB, that
 * the game draws on the wall about 64 units across whatever its size.
 *
 * Animated sprays are VTF frames, which the game plays at a fixed 5 frames a
 * second: a GIF is sampled every 0.2 s so it keeps its speed (or every frame
 * is kept, and it plays at 5 fps whatever its own timing).
 *
 * Fading ("proximity") sprays are mipmaps. The graphics card draws a texture
 * from the mipmap level closest to its size on screen, so the full-size
 * level shows up close and each smaller one twice as far away. Put a
 * different picture in a smaller level and the spray changes with distance.
 * The No LOD flag keeps low texture settings from skipping the first levels.
 *
 * A spray here is a list of stages, the first shown up close and each next
 * one from a mipmap level further on. Each stage's frames are prepared as
 * squares once (prepareStage); build turns them into the VTF.
 */

import { decodeGif, readGifInfo } from "@/lib/gif"
import { encodeDxt1, encodeDxt5 } from "@/lib/dxt"
import { halve, levelBytes, writeVtf, type VtfFormat } from "@/lib/vtf"

/** The largest spray TF2 will send to other players. */
export const LIMIT = 512 * 1024
export const VTF_HEADER = 80
/** Animated sprays play at this rate, whatever the file says. */
export const FPS = 5
/** How wide the game draws a spray, in units, whatever the texture's size. */
export const SPRAY_UNITS = 64
/** TF2's default fov_desired 90 is horizontal at 4:3, so 73.74° vertical on any screen. */
const TAN_HALF_VFOV = 0.75
/** Eye height of a standing player, and how tall one is, in units. */
export const EYE = 68
export const PLAYER = 83
/** Hammer units to metres, at TF2's scale (0.75 inch). */
export const METRES = 0.01905
export const MAX_FRAMES = 1000
export const SIZES = [1024, 512, 256, 128, 64, 32] as const

export type Format = VtfFormat
export type Fit = "contain" | "cover"
export type Timing = "real" | "every"
export type Size = (typeof SIZES)[number]

/** What the player picked, read once. */
export type Source =
  | { kind: "still"; image: HTMLCanvasElement; width: number; height: number }
  | { kind: "gif"; bytes: Uint8Array; width: number; height: number; delays: number[] }
  | { kind: "empty" }

/** A source drawn into squares, one per frame the spray will play. */
export interface Prepared {
  side: number
  frames: Uint8ClampedArray[]
}

export interface Stage {
  id: number
  name: string
  source: Source
  prepared: Prepared
  /** Where it starts, in units at 1080p: kept when the size changes, turned into a mipmap level. */
  distance: number
}

export interface Settings {
  size: Size | "auto"
  format: Format
  /** For a single stage: mipmaps, so it doesn't shimmer from afar. Fading sprays always have them. */
  mipmaps: boolean
}

export const SETTINGS: Settings = { size: "auto", format: "dxt1", mipmaps: true }

/** The texture's size for a size choice: 1024 squeezes to 1024 × 1020 to come in under 512 KB. */
export const dims = (size: Size): [number, number] => (size === 1024 ? [1024, 1020] : [size, size])

export function levelCount(width: number, height: number) {
  let n = 1
  while (width > 1 || height > 1) {
    width = Math.max(1, width >> 1)
    height = Math.max(1, height >> 1)
    n++
  }
  return n
}

export function fileBytes(size: Size, frames: number, format: Format, mipmaps: boolean) {
  let [w, h] = dims(size)
  const levels = mipmaps ? levelCount(w, h) : 1
  let total = VTF_HEADER
  for (let i = 0; i < levels; i++) {
    total += levelBytes(format, w, h) * frames
    w = Math.max(1, w >> 1)
    h = Math.max(1, h >> 1)
  }
  return total
}

export const fits = (size: Size, frames: number, format: Format, mipmaps: boolean) => fileBytes(size, frames, format, mipmaps) <= LIMIT

/** The biggest square a source with this many frames could ever need: the size DXT1 without mipmaps allows. */
const sideFor = (frames: number) => SIZES.find((s) => s < 1024 && fits(s, frames, "dxt1", false)) ?? 32
const stillSide = 1024

/** Screen pixels a spray covers at a distance, on a screen this many pixels tall. */
export const screenPixels = (distance: number, screenHeight: number) => (SPRAY_UNITS * screenHeight) / (2 * TAN_HALF_VFOV * distance)

/** The mipmap level a card would pick (fractional: trilinear filtering blends the two around it). */
export function levelAt(distance: number, textureHeight: number, screenHeight: number) {
  return Math.max(0, Math.log2(textureHeight / screenPixels(distance, screenHeight)))
}

/** Where a level is drawn exactly at its own size, so shows alone. */
export const distanceOf = (level: number, textureHeight: number, screenHeight: number) =>
  (SPRAY_UNITS * screenHeight * 2 ** level) / (2 * TAN_HALF_VFOV * textureHeight)

const REFERENCE_SCREEN = 1080

// ——— Reading pictures ———

function canvas(width: number, height: number) {
  const c = document.createElement("canvas")
  c.width = width
  c.height = height
  return c
}

/** Draws an image into a square, whole (contain) or filling it (cover), and reads its pixels. */
function square(image: CanvasImageSource, width: number, height: number, side: number, fit: Fit) {
  const c = canvas(side, side)
  const ctx = c.getContext("2d", { willReadFrequently: true })!
  const scale = fit === "contain" ? Math.min(side / width, side / height) : Math.max(side / width, side / height)
  const w = width * scale, h = height * scale
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(image, (side - w) / 2, (side - h) / 2, w, h)
  return ctx.getImageData(0, 0, side, side).data
}

/** A still picture, shrunk by the browser to at most 2048 on its long side. */
export async function readStill(file: Blob): Promise<Source> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const c = canvas(width, height)
  const ctx = c.getContext("2d")!
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return { kind: "still", image: c, width, height }
}

export function readGif(bytes: Uint8Array): Source {
  const info = readGifInfo(bytes)
  return { kind: "gif", bytes, width: info.width, height: info.height, delays: info.delays }
}

/** Which GIF frame each spray frame shows: every 0.2 s of it, or each frame once. */
export function gifPlan(delays: number[], timing: Timing) {
  if (timing === "every" || delays.length <= 1) return delays.map((_, i) => i).slice(0, MAX_FRAMES)
  const total = delays.reduce((a, b) => a + b, 0)
  const count = Math.min(MAX_FRAMES, Math.max(1, Math.round(total / (1000 / FPS))))
  const plan: number[] = []
  let frame = 0, ends = delays[0]
  for (let k = 0; k < count; k++) {
    // The middle of each 0.2 s slot, so short frames between samples aren't all lost to the slot's edge.
    const t = (k + 0.5) * (1000 / FPS) * (total / (count * (1000 / FPS)))
    while (t >= ends && frame < delays.length - 1) ends += delays[++frame]
    plan.push(frame)
  }
  return plan
}

export const gifSeconds = (delays: number[]) => delays.reduce((a, b) => a + b, 0) / 1000

/** The source's frames as squares, sized for the most the budget could ever allow them. */
export function prepareStage(source: Source, fit: Fit, timing: Timing): Prepared {
  if (source.kind === "empty") return { side: 1, frames: [new Uint8ClampedArray(4)] }
  if (source.kind === "still") return { side: stillSide, frames: [square(source.image, source.width, source.height, stillSide, fit)] }
  const plan = gifPlan(source.delays, timing)
  const side = sideFor(plan.length)
  const wanted = new Map<number, number[]>()
  plan.forEach((frame, k) => wanted.set(frame, [...(wanted.get(frame) ?? []), k]))
  const frames: Uint8ClampedArray[] = new Array(plan.length)
  const full = canvas(source.width, source.height)
  const ctx = full.getContext("2d")!
  decodeGif(
    source.bytes,
    (rgba, index) => {
      ctx.putImageData(new ImageData(rgba, source.width, source.height), 0, 0)
      const data = square(full, source.width, source.height, side, fit)
      for (const k of wanted.get(index) ?? []) frames[k] = data
    },
    (index) => wanted.has(index)
  )
  return { side, frames }
}

export const frameCount = (stages: Stage[]) => Math.max(1, ...stages.map((s) => s.prepared.frames.length))

// ——— Building ———

/** Each stage's mipmap level for a texture this tall: from its distance, each after the last. */
export function stageLevels(stages: Stage[], textureHeight: number, levels: number) {
  const out: number[] = []
  stages.forEach((stage, i) => {
    if (i === 0) return out.push(0)
    const wanted = Math.round(levelAt(stage.distance, textureHeight, REFERENCE_SCREEN))
    out.push(Math.max(out[i - 1] + 1, wanted))
  })
  // Stages pushed past the last level don't show at all.
  return out.map((l) => (l < levels ? l : -1))
}

export function usesMipmaps(stages: Stage[], settings: Settings) {
  return stages.length > 1 || settings.mipmaps
}

/** The size chosen, or Auto's pick when it's Auto or the choice doesn't fit; null when even the smallest is too big. */
export function pickSize(stages: Stage[], settings: Settings): Size | null {
  const frames = frameCount(stages)
  const mips = usesMipmaps(stages, settings)
  if (settings.size !== "auto" && fits(settings.size, frames, settings.format, mips)) return settings.size
  // No more pixels than the pictures have (to the next power of two).
  const most = Math.max(...stages.map((s) => (s.source.kind === "empty" ? 0 : Math.max(s.source.width, s.source.height))))
  const fitting = SIZES.filter((s) => fits(s, frames, settings.format, mips))
  // Auto stops at 512: 1024 only helps a step from the wall, and costs mipmaps.
  return fitting.find((s) => s <= 512 && s <= Math.max(32, 2 ** Math.ceil(Math.log2(most)))) ?? fitting[0] ?? null
}

/** Scales pixels: halving while it can (a clean box filter), the browser for the rest. */
function resize(rgba: Uint8ClampedArray | Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  let data: Uint8ClampedArray | Uint8Array = rgba, w = sw, h = sh
  while (w >= dw * 2 && h >= dh * 2) {
    data = halve(data, w, h)
    w >>= 1
    h >>= 1
  }
  if (w === dw && h === dh) return data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data.buffer, data.byteOffset, data.length)
  const from = canvas(w, h)
  from.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0)
  const to = canvas(dw, dh)
  const ctx = to.getContext("2d", { willReadFrequently: true })!
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(from, 0, 0, dw, dh)
  return ctx.getImageData(0, 0, dw, dh).data
}

export interface Built {
  vtf: Uint8Array
  width: number
  height: number
  format: Format
  frames: number
  /** Encoded images, [level][frame], for the preview to decode. */
  levels: Uint8Array[][]
  /** Each level's size. */
  sizes: [number, number][]
  /** Which stage each level shows. */
  stageOf: number[]
  /** Stages that start past the last level. */
  hidden: number[]
}

const encode = (format: Format, rgba: Uint8ClampedArray, w: number, h: number) => {
  if (format === "dxt1") return encodeDxt1(rgba, w, h)
  if (format === "dxt5") return encodeDxt5(rgba, w, h)
  const out = new Uint8Array(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = rgba[i + 2]
    out[i + 1] = rgba[i + 1]
    out[i + 2] = rgba[i]
    out[i + 3] = rgba[i + 3]
  }
  return out
}

export function build(stages: Stage[], settings: Settings, size: Size): Built {
  const [width, height] = dims(size)
  const frames = frameCount(stages)
  const mips = usesMipmaps(stages, settings)
  const count = mips ? levelCount(width, height) : 1
  const starts = stageLevels(stages, height, count)
  const sizes: [number, number][] = []
  const stageOf: number[] = []
  const levels: Uint8Array[][] = []
  let previous: Uint8ClampedArray[] = []
  let translucent = false, holes = false
  let average: [number, number, number] = [0, 0, 0]
  let w = width, h = height
  for (let level = 0; level < count; level++) {
    let stage = 0
    starts.forEach((s, i) => s >= 0 && s <= level && (stage = i))
    const fresh = starts[stage] === level
    const images: Uint8ClampedArray[] = []
    for (let f = 0; f < frames; f++) {
      let rgba: Uint8ClampedArray
      if (fresh) {
        const { side, frames: own } = stages[stage].prepared
        rgba = resize(own[f % own.length], side, side, w, h)
      } else rgba = resize(previous[f], sizes[level - 1][0], sizes[level - 1][1], w, h)
      images.push(rgba)
      for (let i = 3; i < rgba.length; i += 4) {
        if (rgba[i] < 255) translucent = true
        if (rgba[i] < 128) holes = true
      }
    }
    sizes.push([w, h])
    stageOf.push(stage)
    levels.push(images.map((rgba) => encode(settings.format, rgba, w, h)))
    previous = images
    if (level === 0) average = averageColour(images[0])
    w = Math.max(1, w >> 1)
    h = Math.max(1, h >> 1)
  }

  const flags =
    0x0004 | // clamp S
    0x0008 | // clamp T
    0x0200 | // no level of detail: low texture settings mustn't skip the close-up levels
    (mips ? 0 : 0x0100) | // no mipmaps
    (settings.format === "dxt1" ? (holes ? 0x1000 : 0) : translucent ? 0x2000 : 0) // one- or eight-bit alpha
  const vtf = writeVtf({ width, height, format: settings.format, flags, levels, average })
  return { vtf, width, height, format: settings.format, frames, levels, sizes, stageOf, hidden: starts.flatMap((s, i) => (s < 0 ? [i] : [])) }
}

function averageColour(rgba: Uint8ClampedArray): [number, number, number] {
  let r = 0, g = 0, b = 0, weight = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255
    r += (rgba[i] / 255) * a
    g += (rgba[i + 1] / 255) * a
    b += (rgba[i + 2] / 255) * a
    weight += a
  }
  return weight ? [r / weight, g / weight, b / weight] : [0, 0, 0]
}

/** A name the game's file system and every zip tool accept. */
export const cleanName = (name: string) =>
  name
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "spray"

/** The material the game makes when you import a spray, for vgui/logos/<name>. */
export const vmt = (name: string) => `"UnlitGeneric"
{
	"$basetexture"	"vgui/logos/${name}"
	"$translucent"	"1"
	"$ignorez"	"1"
	"$vertexcolor"	"1"
	"$vertexalpha"	"1"
}
`

/** The one the options menu's spray picker shows. */
export const uiVmt = (name: string) => `"UnlitGeneric"
{
	"$translucent"	"1"
	"$basetexture"	"vgui/logos/${name}"
	"$vertexcolor"	"1"
	"$vertexalpha"	"1"
	"$no_fullbright"	"1"
	"$ignorez"	"1"
}
`

export { REFERENCE_SCREEN }
