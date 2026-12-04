import * as React from "react"
import { Button } from "@/components/ui/button"
import { CheckIcon, CopyIcon, DownloadSimpleIcon } from "@/components/ui/icons"
import { lookupFromFiles, MissingFile } from "@/lib/source/game"
import { cn } from "@/lib/utils"
import { encodeVtf } from "@/lib/vtf"
import { makeZip, type ZipEntry } from "@/lib/zip"
import { ArgbPicker, hsvaToRgba, parseRgb, rgbaToHsva, rgbHex, type Hsva } from "./crosshair/ArgbPicker"
import { placement, render, type DrawPath } from "./crosshair/game-draw"
import { pointAtCrosshair, readWeaponScripts, type WeaponScript } from "./crosshair/weapon-scripts"

/**
 * The Crosshair Maker: a canvas (64, 128 or 256 square, or a width and height
 * of your own) to draw a TF2 crosshair on, pixel by pixel, with a pen, an
 * eraser, mirroring, zoom and undo, an image import, a + marking the centre,
 * and a download that zips the .vtf and
 * .vmt into a folder for tf/custom: on their own, for cl_crosshair_file, or
 * with a weapon script for every weapon pointing at them, which works on
 * casual servers too. Hydrated (client:load).
 */

const STORE = "modworks:crosshair"
const PRESETS = [64, 128, 256]
/** The largest custom side: a bigger drawing no longer fits in the browser's storage. */
const MIN_SIZE = 8
const MAX_SIZE = 512
/** Undo keeps about this many bytes of history, however big the canvas. */
const UNDO_BYTES = 48 * 1024 * 1024
const SWATCHES = ["#ffffff", "#000000", "#f87171", "#fb923c", "#facc15", "#4ade80", "#22d3ee", "#60a5fa", "#c084fc", "#f472b6"]

type Tool = "pen" | "eraser"
/** What the download holds: the crosshair alone, or it and a script for every weapon. */
type Kind = "crosshair" | "weapons"
type Pixels = Uint8ClampedArray
interface Dims {
  w: number
  h: number
}
interface Snapshot extends Dims {
  pixels: Pixels
}

const blank = ({ w, h }: Dims): Pixels => new Uint8ClampedArray(w * h * 4)
const isPowerOfTwo = (n: number) => n > 0 && (n & (n - 1)) === 0
const clampSide = (n: number) => Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(n)))
const isPreset = ({ w, h }: Dims) => w === h && PRESETS.includes(w)

/** cl_crosshair_scale's default. */
const DEFAULT_SCALE = 32

/** A file name TF2 and every zip tool are happy with. */
const cleanName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "crosshair"

/** The drawing as base64, which keeps a 512 × 512 one well inside localStorage. */
function toBase64(bytes: Uint8ClampedArray) {
  let text = ""
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}
function fromBase64(text: string) {
  const raw = atob(text)
  const out = new Uint8ClampedArray(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function loadKind(): Kind {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "null")?.kind === "weapons" ? "weapons" : "crosshair"
  } catch {
    return "crosshair"
  }
}

function loadScale(): string {
  try {
    const scale = JSON.parse(localStorage.getItem(STORE) ?? "null")?.scale
    return typeof scale === "string" && scale.trim() ? scale : String(DEFAULT_SCALE)
  } catch {
    return String(DEFAULT_SCALE)
  }
}

/** Whether the + at the canvas's centre shows; it does until it's turned off. */
function loadCentre(): boolean {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "null")?.centre !== false
  } catch {
    return true
  }
}

/**
 * An image file fitted into a w × h canvas, centred and keeping its shape and
 * transparency. Shrinking smooths it; growing keeps its pixels sharp.
 */
async function imageToPixels(file: Blob, { w, h }: Dims): Promise<Pixels> {
  const bitmap = await createImageBitmap(file)
  try {
    const fit = Math.min(w / bitmap.width, h / bitmap.height)
    const dw = Math.max(1, Math.round(bitmap.width * fit))
    const dh = Math.max(1, Math.round(bitmap.height * fit))
    const off = new OffscreenCanvas(w, h)
    const g = off.getContext("2d")!
    g.imageSmoothingEnabled = fit < 1
    g.imageSmoothingQuality = "high"
    g.drawImage(bitmap, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh)
    return new Uint8ClampedArray(g.getImageData(0, 0, w, h).data)
  } finally {
    bitmap.close()
  }
}

/** The scale as typed, or the default while what's there isn't a number the game would use. */
function parseScale(text: string) {
  const n = Number(text)
  return text.trim() && Number.isFinite(n) && n >= 0 ? Math.min(n, 4096) : DEFAULT_SCALE
}

function load(): Snapshot & { name: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "null")
    // Saved as width and height, or (before custom sizes could be oblong) as one size.
    const w = saved?.w ?? saved?.size
    const h = saved?.h ?? saved?.size
    if (saved?.data && w >= MIN_SIZE && w <= MAX_SIZE && h >= MIN_SIZE && h <= MAX_SIZE) {
      const pixels = fromBase64(saved.data)
      if (pixels.length === w * h * 4) return { w, h, pixels, name: saved.name ?? "" }
    }
    // The first version saved a plain 64 × 64 array.
    if (saved?.pixels?.length === 64 * 64 * 4) return { w: 64, h: 64, pixels: new Uint8ClampedArray(saved.pixels), name: saved.name ?? "" }
  } catch {}
  return { w: 64, h: 64, pixels: blank({ w: 64, h: 64 }), name: "" }
}

/** Redraws a drawing at another size, pixel for pixel, so it looks the same in game. */
function rescale(from: Pixels, old: Dims, next: Dims): Pixels {
  const out = blank(next)
  for (let y = 0; y < next.h; y++) {
    const sy = Math.min(old.h - 1, Math.floor((y * old.h) / next.h))
    for (let x = 0; x < next.w; x++) {
      const sx = Math.min(old.w - 1, Math.floor((x * old.w) / next.w))
      const s = (sy * old.w + sx) * 4
      out.set(from.subarray(s, s + 4), (y * next.w + x) * 4)
    }
  }
  return out
}

/** The checkerboard behind transparent pixels, as a two by two tile. */
function checkerTile() {
  const tile = new OffscreenCanvas(2, 2)
  const g = tile.getContext("2d")!
  g.fillStyle = "#232328"
  g.fillRect(0, 0, 2, 2)
  g.fillStyle = "#1c1c20"
  g.fillRect(1, 0, 1, 1)
  g.fillRect(0, 1, 1, 1)
  return tile
}

export function CrosshairMaker() {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const preview = React.useRef<HTMLCanvasElement>(null)
  const dims = React.useRef<Dims>({ w: 64, h: 64 })
  const pixels = React.useRef<Pixels>(blank({ w: 64, h: 64 }))
  const undo = React.useRef<Snapshot[]>([])
  const redo = React.useRef<Snapshot[]>([])
  const last = React.useRef<[number, number] | null>(null)
  const erasing = React.useRef(false)
  const tile = React.useRef<OffscreenCanvas | null>(null)
  // The view: how far it's zoomed in (1 shows the whole grid) and the cell at
  // its centre. Kept in a ref so drawing doesn't wait on React.
  const view = React.useRef({ zoom: 1, cx: 32, cy: 32 })
  const pan = React.useRef<{ x: number; y: number; cx: number; cy: number } | null>(null)
  const space = React.useRef(false)
  const [zoom, setZoom] = React.useState(1)

  const [size, setSize] = React.useState<Dims>({ w: 64, h: 64 })
  const [custom, setCustom] = React.useState(false)
  const [customW, setCustomW] = React.useState("96")
  const [customH, setCustomH] = React.useState("64")
  const [tool, setTool] = React.useState<Tool>("pen")
  const [color, setColor] = React.useState<Hsva>({ h: 0, s: 0, v: 1, a: 255 })
  const [brush, setBrush] = React.useState(1)
  const [mirrorX, setMirrorX] = React.useState(true)
  const [mirrorY, setMirrorY] = React.useState(true)
  const [name, setName] = React.useState("")
  const [, setVersion] = React.useState(0)
  const [copied, setCopied] = React.useState(false)
  const [kind, setKind] = React.useState<Kind>("crosshair")
  const [scaleText, setScaleText] = React.useState(String(DEFAULT_SCALE))
  const scale = parseScale(scaleText)
  const path: DrawPath = kind === "weapons" ? "script" : "file"
  // What the preview draws with, for draw(), which reads refs rather than state.
  const previewWith = React.useRef({ scale, path })
  previewWith.current = { scale, path }
  const [centre, setCentre] = React.useState(true)
  const showCentre = React.useRef(centre)
  showCentre.current = centre
  const imageInput = React.useRef<HTMLInputElement>(null)
  const [importError, setImportError] = React.useState<string>()
  const [dropping, setDropping] = React.useState(false)
  const [scripts, setScripts] = React.useState<WeaponScript[] | null>(null)
  const [scriptStatus, setScriptStatus] = React.useState<{ loading: boolean; error?: string }>({ loading: false })
  const folderInput = React.useRef<HTMLInputElement>(null)

  const file = cleanName(name)
  const command = kind === "weapons" ? `cl_crosshair_file ""` : `cl_crosshair_file ../replay/thumbnails/${file}`
  const longest = Math.max(size.w, size.h)
  /** Deep enough that a cell can fill a good part of the canvas, whatever its size. */
  const maxZoom = Math.max(16, longest / 4)

  /** Where the grid sits in the canvas's own pixels: its cell size and top left corner. */
  const layout = () => {
    const px = canvas.current?.width ?? 1
    const { w, h } = dims.current
    const { zoom, cx, cy } = view.current
    const cell = (px / Math.max(w, h)) * zoom
    return { px, cell, ox: px / 2 - cx * cell, oy: px / 2 - cy * cell }
  }

  // Draws what's in view: a checkerboard for transparency, the pixels, and
  // the grid, with every eighth line and the two through the middle a little
  // brighter. Lines too close together to see are left out.
  const draw = React.useCallback(() => {
    const el = canvas.current
    if (!el) return
    const { w, h } = dims.current
    const dpr = window.devicePixelRatio || 1
    const box = Math.max(1, Math.round((el.getBoundingClientRect().width || 512) * dpr))
    if (el.width !== box) el.width = el.height = box
    const g = el.getContext("2d")!
    g.imageSmoothingEnabled = false
    const { px, cell, ox, oy } = layout()
    const at = (i: number, origin: number) => Math.round(origin + i * cell)
    const left = Math.max(0, ox)
    const top = Math.max(0, oy)
    const right = Math.min(px, ox + w * cell)
    const bottom = Math.min(px, oy + h * cell)

    g.fillStyle = "#151518"
    g.fillRect(0, 0, px, px)
    tile.current ??= checkerTile()
    const checker = g.createPattern(tile.current, "repeat")!
    checker.setTransform(new DOMMatrix([cell, 0, 0, cell, ox, oy]))
    g.fillStyle = checker
    g.fillRect(left, top, right - left, bottom - top)

    const off = new OffscreenCanvas(w, h)
    off.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels.current), w, h), 0, 0)
    g.drawImage(off, ox, oy, w * cell, h * cell)

    const x0 = Math.max(1, Math.floor(-ox / cell))
    const x1 = Math.min(w - 1, Math.ceil((px - ox) / cell))
    const y0 = Math.max(1, Math.floor(-oy / cell))
    const y1 = Math.min(h - 1, Math.ceil((px - oy) / cell))
    const visible = 5 * dpr
    const lines = (style: string, keepX: (i: number) => boolean, keepY: (i: number) => boolean) => {
      g.strokeStyle = style
      g.beginPath()
      for (let i = x0; i <= x1; i++)
        if (keepX(i)) {
          g.moveTo(at(i, ox) + 0.5, top)
          g.lineTo(at(i, ox) + 0.5, bottom)
        }
      for (let i = y0; i <= y1; i++)
        if (keepY(i)) {
          g.moveTo(left, at(i, oy) + 0.5)
          g.lineTo(right, at(i, oy) + 0.5)
        }
      g.stroke()
    }
    g.lineWidth = Math.max(1, Math.round(dpr * 0.5))
    const midX = w / 2
    const midY = h / 2
    if (cell >= visible) lines("rgba(255,255,255,0.045)", (i) => i % 8 !== 0 && i !== midX, (i) => i % 8 !== 0 && i !== midY)
    if (cell * 8 >= visible) lines("rgba(255,255,255,0.1)", (i) => i % 8 === 0 && i !== midX, (i) => i % 8 === 0 && i !== midY)
    lines("rgba(255,255,255,0.28)", (i) => i === midX, (i) => i === midY)

    // The centre: a + in the accent colour with a dark edge, the same size on
    // screen at any zoom, where the game puts the middle of the screen.
    if (showCentre.current) {
      const x = ox + midX * cell
      const y = oy + midY * cell
      const arm = Math.round(9 * dpr)
      const t = Math.max(1, Math.round(1.5 * dpr))
      const edge = Math.max(1, Math.round(dpr))
      const cross = (thick: number, reach: number, style: string) => {
        g.fillStyle = style
        g.fillRect(Math.round(x - reach), Math.round(y - thick / 2), 2 * reach, thick)
        g.fillRect(Math.round(x - thick / 2), Math.round(y - reach), thick, 2 * reach)
      }
      cross(t + 2 * edge, arm + edge, "rgba(0,0,0,0.75)")
      cross(t, arm, getComputedStyle(el).getPropertyValue("--mod").trim() || "#4ade80")
    }

    // The preview: the crosshair as the game draws it, one screen pixel to
    // one of the display's, on a game-ish background.
    const p = preview.current
    if (p) {
      const side = Math.max(2, 2 * Math.round(((p.getBoundingClientRect().width || 288) * dpr) / 2))
      if (p.width !== side) p.width = p.height = side
      const pg = p.getContext("2d")!
      pg.clearRect(0, 0, side, side)
      const { scale, path } = previewWith.current
      const drawn = render(pixels.current, w, h, placement(path, scale, w, h), side, side)
      if (drawn) {
        const piece = new OffscreenCanvas(drawn.image.width, drawn.image.height)
        piece.getContext("2d")!.putImageData(drawn.image, 0, 0)
        pg.drawImage(piece, drawn.x, drawn.y)
      }
    }
  }, [])

  function save() {
    try {
      const { w, h } = dims.current
      localStorage.setItem(STORE, JSON.stringify({ w, h, name, kind, scale: scaleText, centre, data: toBase64(pixels.current) }))
    } catch {}
  }

  function changed() {
    draw()
    setVersion((v) => v + 1)
    save()
  }

  /** Shows a size in the Canvas controls: a preset, or Custom with its numbers filled in. */
  function showSize(next: Dims) {
    setSize(next)
    const oblong = !isPreset(next)
    setCustom(oblong)
    if (oblong) {
      setCustomW(String(next.w))
      setCustomH(String(next.h))
    }
  }

  React.useEffect(() => {
    const saved = load()
    dims.current = { w: saved.w, h: saved.h }
    pixels.current = saved.pixels
    view.current = { zoom: 1, cx: saved.w / 2, cy: saved.h / 2 }
    showSize({ w: saved.w, h: saved.h })
    setName(saved.name)
    setKind(loadKind())
    setScaleText(loadScale())
    setCentre(loadCentre())
    draw()
    // Render again with the saved drawing in place, so the download button
    // knows there's something to download.
    setVersion((v) => v + 1)
    const resize = new ResizeObserver(draw)
    if (canvas.current) resize.observe(canvas.current)
    if (preview.current) resize.observe(preview.current)
    return () => resize.disconnect()
  }, [draw])

  React.useEffect(save, [name, kind, scaleText, centre])
  React.useEffect(draw, [scale, path, centre])

  function snapshot(): Snapshot {
    return { ...dims.current, pixels: new Uint8ClampedArray(pixels.current) }
  }

  function remember() {
    undo.current.push(snapshot())
    const keep = Math.max(10, Math.floor(UNDO_BYTES / pixels.current.length))
    if (undo.current.length > keep) undo.current.splice(0, undo.current.length - keep)
    redo.current = []
  }

  /** Puts a snapshot back, its size included. */
  function restore(state: Snapshot) {
    const resized = state.w !== dims.current.w || state.h !== dims.current.h
    dims.current = { w: state.w, h: state.h }
    pixels.current = state.pixels
    if (resized) {
      showSize({ w: state.w, h: state.h })
      view.current = { zoom: 1, cx: state.w / 2, cy: state.h / 2 }
      setZoom(1)
    }
    changed()
  }

  function step(from: React.RefObject<Snapshot[]>, to: React.RefObject<Snapshot[]>) {
    const state = from.current.pop()
    if (!state) return
    to.current.push(snapshot())
    restore(state)
  }

  /** Changes the canvas size, redrawing what's there at the new size. */
  function resizeTo(next: Dims) {
    const target = { w: clampSide(next.w), h: clampSide(next.h) }
    if (target.w === dims.current.w && target.h === dims.current.h) return
    remember()
    restore({ ...target, pixels: rescale(pixels.current, dims.current, target) })
  }

  function applyCustom() {
    const w = parseInt(customW, 10)
    const h = parseInt(customH, 10)
    const target = {
      w: Number.isFinite(w) ? clampSide(w) : dims.current.w,
      h: Number.isFinite(h) ? clampSide(h) : dims.current.h,
    }
    setCustomW(String(target.w))
    setCustomH(String(target.h))
    resizeTo(target)
  }

  // One dab of the brush at a cell, mirrored as asked.
  function paint(cx: number, cy: number, erase: boolean) {
    const { w, h } = dims.current
    const [r, g, b, a] = hsvaToRgba(color)
    const data = pixels.current
    const set = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return
      const i = (y * w + x) * 4
      if (erase) data.set([0, 0, 0, 0], i)
      else data.set([r, g, b, a], i)
    }
    const start = -Math.floor((brush - 1) / 2)
    for (let dy = 0; dy < brush; dy++)
      for (let dx = 0; dx < brush; dx++) {
        const x = cx + start + dx
        const y = cy + start + dy
        set(x, y)
        if (mirrorX) set(w - 1 - x, y)
        if (mirrorY) set(x, h - 1 - y)
        if (mirrorX && mirrorY) set(w - 1 - x, h - 1 - y)
      }
  }

  /** A point on screen in the canvas's own pixels. */
  function local(clientX: number, clientY: number) {
    const el = canvas.current!
    const rect = el.getBoundingClientRect()
    const scale = el.width / rect.width
    return [(clientX - rect.left) * scale, (clientY - rect.top) * scale] as const
  }

  /** The cell under the pointer, or null off the grid (an oblong grid leaves room around it). */
  function cellAt(event: React.PointerEvent<HTMLCanvasElement>, clamp: boolean): [number, number] | null {
    const { w, h } = dims.current
    const [lx, ly] = local(event.clientX, event.clientY)
    const { cell, ox, oy } = layout()
    const x = Math.floor((lx - ox) / cell)
    const y = Math.floor((ly - oy) / cell)
    if (!clamp && (x < 0 || y < 0 || x >= w || y >= h)) return null
    return [Math.min(w - 1, Math.max(0, x)), Math.min(h - 1, Math.max(0, y))]
  }

  /**
   * Keeps the grid in view: along a side that fits it's held in the middle,
   * and along one that doesn't, its edges can't come inside the view.
   */
  function settle(zoom: number, cx: number, cy: number) {
    const { w, h } = dims.current
    const half = Math.max(w, h) / (2 * zoom)
    const clamp = (v: number, side: number) => (side <= 2 * half ? side / 2 : Math.min(side - half, Math.max(half, v)))
    view.current = { zoom, cx: clamp(cx, w), cy: clamp(cy, h) }
    setZoom(zoom)
    draw()
  }
  const fit = () => settle(1, dims.current.w / 2, dims.current.h / 2)

  /** Zooms to `next`, keeping the cell under a point (the middle by default) where it is. */
  function zoomTo(next: number, point?: readonly [number, number]) {
    const { w, h } = dims.current
    const zoom = Math.min(Math.max(16, Math.max(w, h) / 4), Math.max(1, next))
    const { px, cell, ox, oy } = layout()
    const [lx, ly] = point ?? [px / 2, px / 2]
    const gx = (lx - ox) / cell
    const gy = (ly - oy) / cell
    const nextCell = (px / Math.max(w, h)) * zoom
    settle(zoom, gx - (lx - px / 2) / nextCell, gy - (ly - px / 2) / nextCell)
  }
  const zoomStep = (dir: 1 | -1) => {
    const steps = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128].filter((z) => z <= maxZoom)
    const now = view.current.zoom
    const next =
      dir > 0 ? steps.find((z) => z > now + 0.01) ?? maxZoom : [...steps].reverse().find((z) => z < now - 0.01) ?? 1
    zoomTo(next)
  }

  // The wheel zooms around the pointer. React's wheel events can't stop the
  // page scrolling, so it's a listener of its own.
  React.useEffect(() => {
    const el = canvas.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0018))
      zoomTo(view.current.zoom * factor, local(event.clientX, event.clientY))
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  })

  // A line of dabs from the last cell to this one, so a fast drag leaves no gaps.
  function strokeTo([x1, y1]: [number, number]) {
    const erase = erasing.current
    const [x0, y0] = last.current ?? [x1, y1]
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
    for (let i = 0; i <= steps; i++) paint(Math.round(x0 + ((x1 - x0) * i) / steps), Math.round(y0 + ((y1 - y0) * i) / steps), erase)
    last.current = [x1, y1]
    draw()
  }

  // The middle button, or the left with Space held, drags the view around;
  // otherwise left draws and right erases, starting on the grid.
  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    const panning = event.button === 1 || (event.button === 0 && space.current)
    if (!panning && event.button !== 0 && event.button !== 2) return
    event.preventDefault()
    if (panning) {
      event.currentTarget.setPointerCapture(event.pointerId)
      const [x, y] = local(event.clientX, event.clientY)
      pan.current = { x, y, cx: view.current.cx, cy: view.current.cy }
      return
    }
    const cell = cellAt(event, false)
    if (!cell) return
    event.currentTarget.setPointerCapture(event.pointerId)
    erasing.current = tool === "eraser" || event.button === 2
    remember()
    last.current = null
    strokeTo(cell)
  }
  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    if (pan.current) {
      const [x, y] = local(event.clientX, event.clientY)
      const { cell } = layout()
      const start = pan.current
      settle(view.current.zoom, start.cx - (x - start.x) / cell, start.cy - (y - start.y) / cell)
      return
    }
    strokeTo(cellAt(event, true)!)
  }
  function onPointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    event.currentTarget.releasePointerCapture(event.pointerId)
    if (pan.current) {
      pan.current = null
      return
    }
    last.current = null
    changed()
  }

  function clear() {
    remember()
    pixels.current = blank(dims.current)
    changed()
  }

  /** Puts an uploaded, dropped or pasted image on the canvas in place of what's there. */
  async function importImage(file: Blob) {
    setImportError(undefined)
    if (file.type && !file.type.startsWith("image/")) {
      setImportError("That isn't an image. Pick a PNG, JPG, GIF, WebP or BMP.")
      return
    }
    let next: Pixels
    try {
      next = await imageToPixels(file, dims.current)
    } catch {
      setImportError("Couldn't read that image. Try saving it as a PNG first.")
      return
    }
    remember()
    pixels.current = next
    changed()
  }

  // Ctrl+V pastes an image from the clipboard onto the canvas.
  React.useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      if (event.target instanceof Element && event.target.closest("input, textarea, select")) return
      const image = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"))
      if (!image) return
      event.preventDefault()
      importImage(image)
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  })

  // Keys: B the pen, E the eraser, Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z) undo
  // and redo, + and - zoom, 0 fits the grid, C shows or hides the centre
  // mark, and Space held drags the view.
  React.useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.target instanceof Element && event.target.closest("input, textarea, select")) return
      const key = event.key.toLowerCase()
      if (event.ctrlKey || event.metaKey) {
        if (key === "z" && !event.shiftKey) step(undo, redo)
        else if (key === "y" || (key === "z" && event.shiftKey)) step(redo, undo)
        else return
        event.preventDefault()
      } else if (key === " ") {
        space.current = true
        canvas.current?.classList.add("cursor-grab")
        event.preventDefault()
      } else if (key === "b") setTool("pen")
      else if (key === "e") setTool("eraser")
      else if (key === "+" || key === "=") zoomStep(1)
      else if (key === "-") zoomStep(-1)
      else if (key === "0") fit()
      else if (key === "c") setCentre((on) => !on)
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key !== " ") return
      space.current = false
      canvas.current?.classList.remove("cursor-grab")
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener("keyup", onKeyUp)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("keyup", onKeyUp)
    }
  })

  /** Reads the weapon scripts from the player's tf folder, for the all-weapons download. */
  async function openFolder(files: File[]) {
    const lookup = lookupFromFiles(files)
    if (!lookup) {
      setScriptStatus({ loading: false, error: "That folder doesn't have TF2's game files in it. Pick the tf folder inside Team Fortress 2." })
      return
    }
    setScriptStatus({ loading: true })
    try {
      setScripts(await readWeaponScripts(lookup))
      setScriptStatus({ loading: false })
    } catch (error) {
      const text =
        error instanceof MissingFile
          ? `Couldn't find ${error.path}. Pick the tf folder inside Team Fortress 2.`
          : `Couldn't read the weapon scripts: ${(error as Error).message}`
      setScriptStatus({ loading: false, error: text })
    }
  }

  // In development, a way in for automated checks, which can't use a folder picker.
  React.useEffect(() => {
    if (import.meta.env.DEV) (window as any).__crosshairMakerScripts = (list: WeaponScript[]) => setScripts(list)
  })

  function download() {
    const { w, h } = dims.current
    const material = `vgui/replay/thumbnails/${file}`
    const dir = `${file}/materials/vgui/replay/thumbnails`
    const weapons = kind === "weapons" ? scripts : null
    // The size itself lives in the .vtf's header; the .vmt only notes it.
    const vmt = [
      `// ${file}: a ${w} x ${h} crosshair, made with modworks.tf's Crosshair Maker`,
      `"UnlitGeneric"`,
      `{`,
      `\t"$translucent" 1`,
      `\t"$basetexture" "${material}"`,
      `\t"$vertexcolor" 1`,
      `\t"$no_fullbright" 1`,
      `\t"$ignorez" 1`,
      `}`,
      ``,
    ].join("\r\n")
    const entries: ZipEntry[] = [
      { name: `${dir}/${file}.vtf`, data: encodeVtf(pixels.current, w, h) },
      { name: `${dir}/${file}.vmt`, data: vmt },
    ]
    // Each weapon's script from the game, its crosshair pointed at this one.
    let count = 0
    for (const script of weapons ?? []) {
      const data = pointAtCrosshair(script.text, material, w, h)
      if (!data) continue
      entries.push({ name: `${file}/scripts/${script.name}`, data })
      count++
    }
    const readme = weapons
      ? [
          `${file}, a ${w} x ${h} crosshair made with modworks.tf's Crosshair Maker, on all ${count} weapon scripts`,
          ``,
          `1. Put the "${file}" folder in tf/custom.`,
          `2. Start TF2 and type this in the console, so each weapon draws the crosshair its script names:`,
          `   ${command}`,
          `   This works on casual servers too.`,
          `3. For its own colours, set the crosshair colour to white:`,
          `   cl_crosshair_red 255; cl_crosshair_green 255; cl_crosshair_blue 255`,
          `   Any other colour tints it.`,
          ``,
          `The scripts folder holds each weapon's script from your game with only its crosshair`,
          `changed. After a TF2 update that changes weapons, make a new download so they match.`,
          `To undo it, delete the folder.`,
          ``,
          `If another mod in tf/custom has weapon scripts of its own (another crosshair pack, say),`,
          `only one set is used: the one in the folder whose name comes first alphabetically.`,
          ``,
        ]
      : [
          `${file}, a ${w} x ${h} crosshair made with modworks.tf's Crosshair Maker`,
          ``,
          `1. Put the "${file}" folder in tf/custom.`,
          `2. Start TF2 and type this in the console:`,
          `   ${command}`,
          `3. For its own colours, set the crosshair colour to white:`,
          `   cl_crosshair_red 255; cl_crosshair_green 255; cl_crosshair_blue 255`,
          `   Any other colour tints it.`,
          ``,
          `cl_crosshair_scale changes how big it's drawn; 32 is the default.`,
          `Casual servers don't allow this command: download "All weapons" for those.`,
          ``,
        ]
    entries.push({ name: `${file}/README.txt`, data: readme.join("\r\n") })
    const url = URL.createObjectURL(makeZip(entries))
    const a = document.createElement("a")
    a.href = url
    a.download = `${file}.zip`
    // In the page while it's clicked: some browsers ignore a click on a
    // link that isn't.
    a.style.display = "none"
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }

  const empty = !pixels.current.some((v, i) => i % 4 === 3 && v > 0)
  const brushes = longest <= 64 ? [1, 2, 3, 4] : longest <= 128 ? [1, 2, 4, 6] : [1, 2, 4, 8]
  const drawn = placement(path, scale, size.w, size.h)
  const currentRgb = rgbHex(hsvaToRgba(color))
  const typedW = parseInt(customW, 10) || 0
  const typedH = parseInt(customH, 10) || 0
  const label = "text-xs font-medium text-[#74747c]"
  const zoomButton =
    "grid h-7 min-w-7 place-items-center rounded-[5px] px-1.5 text-sm text-muted-foreground transition-colors hover:bg-white/7 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
  const segment = (active: boolean) =>
    cn(
      "h-8 flex-1 rounded-[5px] px-2 text-[13px] font-medium transition-colors",
      active ? "bg-[#3a3a42] text-foreground" : "text-muted-foreground hover:bg-white/7 hover:text-foreground"
    )
  const field =
    "h-9 min-w-0 rounded-md bg-[#151518] px-2.5 text-[13px] ring-1 ring-[#323239] outline-none placeholder:text-[#6a6a6a] focus:ring-[#46464e]"

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="rounded-lg bg-card p-4 ring-1 ring-border">
        {/* As big as the window allows: its height, less the bar and title above. */}
        <div
          className={cn(
            "relative mx-auto aspect-square w-[min(100%,max(18rem,calc(100dvh-17rem)))]",
            dropping && "ring-2 ring-(--mod) ring-offset-2 ring-offset-card"
          )}
          onDragOver={(event) => {
            if (![...event.dataTransfer.types].includes("Files")) return
            event.preventDefault()
            event.dataTransfer.dropEffect = "copy"
            setDropping(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
          }}
          onDrop={(event) => {
            event.preventDefault()
            setDropping(false)
            const image = event.dataTransfer.files[0]
            if (image) importImage(image)
          }}
        >
          <canvas
            ref={canvas}
            className="absolute inset-0 block size-full cursor-crosshair touch-none select-none"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onAuxClick={(event) => event.preventDefault()}
            onContextMenu={(event) => event.preventDefault()}
            aria-label={`The crosshair canvas, ${size.w} by ${size.h} pixels`}
          />
          <div className="absolute right-2 bottom-2 flex items-center gap-1 rounded-md bg-[#25252b]/95 p-0.5 ring-1 ring-[#37373f]">
            <button
              type="button"
              onClick={() => setCentre(!centre)}
              className={cn(zoomButton, "font-mono text-base", centre && "bg-white/10 text-(--mod)")}
              aria-pressed={centre}
              aria-label="Show the centre"
              title="Centre mark (C)"
            >
              +
            </button>
            <span className="h-4 w-px bg-[#37373f]" aria-hidden="true" />
            <button type="button" onClick={() => zoomStep(-1)} disabled={zoom <= 1} className={zoomButton} aria-label="Zoom out">
              −
            </button>
            <button
              type="button"
              onClick={fit}
              className={cn(zoomButton, "w-14 text-xs tabular-nums")}
              aria-label="Fit the whole grid"
              title="Fit (0)"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" onClick={() => zoomStep(1)} disabled={zoom >= maxZoom} className={zoomButton} aria-label="Zoom in">
              +
            </button>
          </div>
        </div>
        <p className="mt-3 text-center text-xs text-muted-foreground">
          Left click draws, right click erases. Scroll to zoom; drag with the middle button or Space to move around. C
          toggles the centre mark.
        </p>
      </div>

      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <div className="flex items-center justify-between">
            <p className={label}>Canvas</p>
            <span className="text-xs tabular-nums text-muted-foreground">
              {size.w} × {size.h}
            </span>
          </div>
          <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={segment(!custom && size.w === preset && size.h === preset)}
                onClick={() => {
                  setCustom(false)
                  resizeTo({ w: preset, h: preset })
                }}
              >
                {preset}
              </button>
            ))}
            <button
              type="button"
              className={segment(custom)}
              onClick={() => {
                setCustomW(String(size.w))
                setCustomH(String(size.h))
                setCustom(true)
              }}
            >
              Custom
            </button>
          </div>
          {custom && (
            <>
              {/* noValidate: the browser would refuse a number outside min and max
                  outright; Apply clamps it into range instead. */}
              <form
                noValidate
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  applyCustom()
                }}
              >
                <input
                  type="number"
                  inputMode="numeric"
                  min={MIN_SIZE}
                  max={MAX_SIZE}
                  value={customW}
                  onChange={(event) => setCustomW(event.target.value)}
                  className={cn(field, "w-0 flex-1 tabular-nums")}
                  aria-label="Canvas width in pixels"
                />
                <span className="text-xs text-muted-foreground" aria-hidden="true">
                  ×
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={MIN_SIZE}
                  max={MAX_SIZE}
                  value={customH}
                  onChange={(event) => setCustomH(event.target.value)}
                  className={cn(field, "w-0 flex-1 tabular-nums")}
                  aria-label="Canvas height in pixels"
                />
                <Button type="submit" variant="secondary" className="h-9 bg-[#3a3a42] px-3 hover:bg-white hover:text-black">
                  Apply
                </Button>
              </form>
              <p className="text-xs/relaxed text-muted-foreground">
                Width × height, each from {MIN_SIZE} to {MAX_SIZE} pixels.{" "}
                {isPowerOfTwo(typedW) && isPowerOfTwo(typedH)
                  ? "Both powers of two, which TF2 handles best."
                  : "Powers of two (32, 64, 128, 256, 512) are safest in TF2."}
                {typedW !== typedH && " TF2 may stretch a crosshair that isn't square to fit a square."}
              </p>
            </>
          )}
          <p className="text-xs/relaxed text-muted-foreground">Changing size redraws what's there to fit; Ctrl+Z undoes it.</p>
          <Button
            variant="secondary"
            className="h-9 bg-[#3a3a42] hover:bg-white hover:text-black"
            onClick={() => imageInput.current?.click()}
          >
            Import an image
          </Button>
          <input
            ref={imageInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const image = event.target.files?.[0]
              event.target.value = ""
              if (image) importImage(image)
            }}
          />
          <p className="text-xs/relaxed text-muted-foreground">
            Or drop one on the canvas, or paste it with Ctrl+V. It's fitted to the canvas and replaces what's there
            (Ctrl+Z undoes it), so pick the size first. Transparent PNGs keep their transparency; a photo fills its
            whole rectangle.
          </p>
          {importError && <p className="text-xs/relaxed text-[#f87171]">{importError}</p>}
        </section>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Tool</p>
          <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
            <button type="button" className={segment(tool === "pen")} onClick={() => setTool("pen")}>
              Pen
            </button>
            <button type="button" className={segment(tool === "eraser")} onClick={() => setTool("eraser")}>
              Eraser
            </button>
          </div>

          <p className={label}>Brush size</p>
          <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
            {brushes.map((option) => (
              <button key={option} type="button" className={segment(brush === option)} onClick={() => setBrush(option)}>
                {option}
              </button>
            ))}
          </div>

          <p className={label}>Mirror</p>
          <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
            <button type="button" className={segment(mirrorX)} onClick={() => setMirrorX(!mirrorX)} aria-pressed={mirrorX}>
              Left ↔ right
            </button>
            <button type="button" className={segment(mirrorY)} onClick={() => setMirrorY(!mirrorY)} aria-pressed={mirrorY}>
              Top ↕ bottom
            </button>
          </div>
        </section>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Colour</p>
          <ArgbPicker
            value={color}
            onChange={(next) => {
              setColor(next)
              setTool("pen")
            }}
            field={field}
          />
          <div className="flex flex-wrap gap-1.5">
            {SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => {
                  // A swatch sets the colour and keeps the alpha.
                  setColor(rgbaToHsva([...parseRgb(swatch), color.a], color.h))
                  setTool("pen")
                }}
                className={cn("size-6 rounded-sm ring-1 ring-[#323239]", currentRgb === swatch && "ring-2 ring-foreground")}
                style={{ background: swatch }}
                aria-label={`Use ${swatch}`}
              />
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <div className="flex items-center justify-between">
            <p className={label}>Preview</p>
            <span className="text-xs tabular-nums text-muted-foreground">
              {drawn.w} × {drawn.h} on screen
            </span>
          </div>
          <canvas
            ref={preview}
            className="block aspect-square w-full bg-[linear-gradient(160deg,#5d6b74,#3d4a3f_55%,#6b5a44)] [image-rendering:pixelated]"
            aria-label={`A preview of the crosshair as TF2 draws it, ${drawn.w} by ${drawn.h} pixels`}
          />
          <div className="flex items-center gap-2">
            <label htmlFor="crosshair-scale" className="min-w-0 flex-1 font-mono text-[12px] text-muted-foreground">
              cl_crosshair_scale
            </label>
            <input
              id="crosshair-scale"
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={scaleText}
              onChange={(event) => setScaleText(event.target.value)}
              onBlur={() => setScaleText(String(scale))}
              className={cn(field, "w-20 tabular-nums")}
            />
          </div>
          <p className="text-xs/relaxed text-muted-foreground">
            Drawn the way TF2 draws it, one game pixel to one of your screen's, as if the game runs at your monitor's
            resolution.{" "}
            {path === "file"
              ? `cl_crosshair_file always draws a square ${drawn.w} × ${drawn.h} at this scale (2 × the scale), whatever the canvas size${
                  size.w > drawn.w || size.h > drawn.h ? `, so a ${size.w} × ${size.h} canvas loses detail` : ""
                }${size.w !== size.h ? " and is stretched square" : ""}.`
              : `Weapon scripts draw the canvas at its own size × scale ÷ 32.`}
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1 bg-[#29292f]" onClick={() => step(undo, redo)}>
              Undo
            </Button>
            <Button variant="secondary" className="flex-1 bg-[#29292f]" onClick={() => step(redo, undo)}>
              Redo
            </Button>
            <Button variant="secondary" className="flex-1 bg-[#29292f] hover:bg-[#e5484d]/20 hover:text-[#e5484d]" onClick={clear}>
              Clear
            </Button>
          </div>
        </section>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Name</p>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="crosshair"
            className={field}
            aria-label="Crosshair name"
            spellCheck={false}
          />
          <p className={label}>Download</p>
          <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
            <button type="button" className={segment(kind === "crosshair")} onClick={() => setKind("crosshair")} aria-pressed={kind === "crosshair"}>
              Crosshair
            </button>
            <button type="button" className={segment(kind === "weapons")} onClick={() => setKind("weapons")} aria-pressed={kind === "weapons"}>
              All weapons
            </button>
          </div>
          {kind === "crosshair" ? (
            <p className="text-xs/relaxed text-muted-foreground">
              The .vtf and .vmt, for cl_crosshair_file. Casual servers don't allow that command; use All weapons there.
            </p>
          ) : (
            <>
              <p className="text-xs/relaxed text-muted-foreground">
                Adds a script to every weapon that draws your crosshair, so it works with cl_crosshair_file "", casual
                included. The scripts come from your own game, so pick your <code>tf</code> folder. Nothing is uploaded.
              </p>
              {scripts ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <CheckIcon className="size-3 shrink-0 text-(--mod)" />
                  <span className="min-w-0 flex-1">{scripts.length} weapon scripts read from your game</span>
                  <button
                    type="button"
                    className="underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => folderInput.current?.click()}
                  >
                    Change
                  </button>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  className="h-9 bg-[#3a3a42] hover:bg-white hover:text-black"
                  onClick={() => folderInput.current?.click()}
                  disabled={scriptStatus.loading}
                >
                  {scriptStatus.loading ? "Reading your weapon scripts…" : "Choose the tf folder"}
                </Button>
              )}
              {scriptStatus.error && <p className="text-xs/relaxed text-[#f87171]">{scriptStatus.error}</p>}
              <input
                ref={folderInput}
                type="file"
                className="hidden"
                {...({ webkitdirectory: "", directory: "" } as object)}
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])]
                  event.target.value = ""
                  if (files.length) openFolder(files)
                }}
              />
            </>
          )}
          <Button
            className="h-9 bg-(--mod) text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"
            onClick={download}
            disabled={empty || (kind === "weapons" && !scripts)}
          >
            <DownloadSimpleIcon />
            Download {file}.zip
          </Button>
          <p className="text-xs/relaxed text-muted-foreground">Then put the folder in tf/custom and run:</p>
          <div className="flex items-center gap-2 rounded-md bg-[#151518] p-2 ring-1 ring-[#323239]">
            <code className="min-w-0 flex-1 truncate text-[11px]">{command}</code>
            <button
              type="button"
              onClick={copyCommand}
              className="grid size-6 shrink-0 place-items-center rounded-[5px] text-muted-foreground hover:bg-white/7 hover:text-foreground"
              aria-label="Copy the command"
            >
              {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
