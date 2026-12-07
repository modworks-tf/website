import * as React from "react"
import { Button } from "@/components/ui/button"
import { DownloadSimpleIcon } from "@/components/ui/icons"
import { isGif, readGifInfo } from "@/lib/gif"
import { lookupFromFiles, MissingFile, openPackage, type FileLookup } from "@/lib/source/game"
import { cn } from "@/lib/utils"
import {
  animated,
  atlasFromGif,
  atlasFromStill,
  build,
  cellAt,
  fadeTimes,
  GAME,
  gifSeconds,
  gravity,
  lifetime,
  LOOK,
  needsParticles,
  PCF_PATH,
  popEnd,
  SECONDS,
  SIZE,
  timeline,
  VPK_NAME,
  type Atlas,
  type Built,
  type Fade,
  type Fit,
  type Look,
  type Mini,
} from "./crit/build"

/**
 * The Crit Icon Maker: a picture or GIF in place of TF2's "CRITICAL HIT!!!"
 * text, previewed as the particle plays it, downloaded as a .vpk for
 * tf/custom. Still pictures with the game's timing need nothing else; GIFs
 * and timing changes also need crit.pcf, read from the player's own tf
 * folder. Everything happens in the browser. Hydrated (client:load).
 */

const STORE = "modworks:crit"
const ACCEPT = "image/*,.gif,.png,.jpg,.jpeg,.webp,.bmp"
/** Bigger stills are shrunk by the browser first: the texture holds 512 pixels at most. */
const STILL_MAX = 1024
const MAX_FILE = 60 * 1024 * 1024
/** The pause between plays in the preview. */
const GAP = 0.7

type Status = { kind: "idle" } | { kind: "loading"; text: string } | { kind: "error"; text: string }
type Source = { kind: "gif"; bytes: Uint8Array } | { kind: "still"; rgba: Uint8ClampedArray; width: number; height: number }

const FADES: { id: Fade; label: string }[] = [
  { id: "game", label: "Second half" },
  { id: "end", label: "At the end" },
  { id: "none", label: "Never" },
]
const MINIS: { id: Mini; label: string }[] = [
  { id: "game", label: "Game's own" },
  { id: "same", label: "My picture" },
  { id: "tinted", label: "Mine, tinted" },
]
const FITS: { id: Fit; label: string }[] = [
  { id: "contain", label: "Whole picture" },
  { id: "cover", label: "Fill the square" },
]

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.style.display = "none"
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const fmtSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const fmtSeconds = (s: number) => `${s.toFixed(s < 10 ? 2 : 1)} s`
const spline = (k: number) => k * k * (3 - 2 * k)
const nextFrame = () => new Promise((r) => setTimeout(r, 30))

/** A still picture's pixels, shrunk by the browser to at most STILL_MAX on its long side. */
async function readStill(file: Blob) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, STILL_MAX / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")!
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return { rgba: ctx.getImageData(0, 0, width, height).data, width, height }
}

function makeAtlas(source: Source, fit: Fit) {
  return source.kind === "gif" ? atlasFromGif(source.bytes, fit) : atlasFromStill(source.rgba, source.width, source.height, fit)
}

export function CritIconMaker() {
  const [status, setStatus] = React.useState<Status>({ kind: "idle" })
  const [name, setName] = React.useState("")
  const [source, setSource] = React.useState<Source | null>(null)
  const [atlas, setAtlas] = React.useState<Atlas | null>(null)
  const [look, setLook] = React.useState<Look>(LOOK)
  const [pcf, setPcf] = React.useState<Uint8Array | null>(null)
  const [folderStatus, setFolderStatus] = React.useState<Status>({ kind: "idle" })
  const [built, setBuilt] = React.useState<Built | null>(null)
  const [making, setMaking] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const folderInput = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "null")
      if (saved) setLook({ ...LOOK, ...saved, seconds: null })
    } catch {}
  }, [])
  React.useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ ...look, seconds: undefined }))
    } catch {}
  }, [look])
  // A new picture or new settings make the last download stale.
  React.useEffect(() => setBuilt(null), [atlas, look, pcf])

  async function open(file: File) {
    if (file.size > MAX_FILE) {
      setStatus({ kind: "error", text: `That file is ${fmtSize(file.size)}. Pick one under ${fmtSize(MAX_FILE)}.` })
      return
    }
    setStatus({ kind: "loading", text: `Reading ${file.name}…` })
    await nextFrame()
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      let next: Source
      if (isGif(bytes) && readGifInfo(bytes).delays.length > 1) next = { kind: "gif", bytes }
      else next = { kind: "still", ...(await readStill(file)) }
      const made = makeAtlas(next, look.fit)
      setSource(next)
      setAtlas(made)
      setName(file.name)
      // A new picture starts from its own length.
      setLook((l) => ({ ...l, seconds: null }))
      setStatus({ kind: "idle" })
    } catch (error) {
      setStatus({ kind: "error", text: `Couldn't read that picture (${(error as Error).message}). Try a PNG, JPG, WebP or GIF.` })
    }
  }

  async function setFit(fit: Fit) {
    setLook((l) => ({ ...l, fit }))
    if (!source) return
    setStatus({ kind: "loading", text: "Redrawing…" })
    await nextFrame()
    setAtlas(makeAtlas(source, fit))
    setStatus({ kind: "idle" })
  }

  async function openFolder(lookup: FileLookup | null) {
    if (!lookup) {
      setFolderStatus({ kind: "error", text: "That folder doesn't have TF2's game files in it. Pick the tf folder inside Team Fortress 2." })
      return
    }
    setFolderStatus({ kind: "loading", text: "Reading crit.pcf from your game files…" })
    try {
      const misc = await openPackage(lookup, "tf2_misc")
      const bytes = await misc.read(PCF_PATH)
      if (!bytes) throw new MissingFile(PCF_PATH)
      setPcf(bytes)
      setFolderStatus({ kind: "idle" })
    } catch (error) {
      const text =
        error instanceof MissingFile
          ? `Couldn't find ${error.path}. Pick the tf folder inside Team Fortress 2.`
          : `Couldn't read the game files: ${(error as Error).message}`
      setFolderStatus({ kind: "error", text })
    }
  }

  // In development, ways in for automated checks, which can't use file pickers.
  React.useEffect(() => {
    if (import.meta.env.DEV) {
      ;(window as any).__critOpen = open
      ;(window as any).__critFolder = openFolder
    }
  })

  async function make() {
    if (!atlas) return
    setMaking(true)
    await nextFrame()
    try {
      const out = build(atlas, look, pcf)
      setBuilt(out)
      save(new Blob([out.vpk as BlobPart], { type: "application/octet-stream" }), VPK_NAME)
    } catch (error) {
      setStatus({ kind: "error", text: `Couldn't make the file: ${(error as Error).message}` })
    }
    setMaking(false)
  }

  const dropProps = {
    onDragOver: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(true)
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false)
    },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(false)
      const dropped = event.dataTransfer.files?.[0]
      if (dropped) open(dropped)
    },
  }
  const picker = (
    <input
      ref={fileInput}
      type="file"
      accept={ACCEPT}
      className="hidden"
      onChange={(event) => {
        const picked = event.target.files?.[0]
        event.target.value = ""
        if (picked) open(picked)
      }}
    />
  )

  const label = "text-xs font-medium text-[#74747c]"
  const segment = (active: boolean) =>
    cn(
      "h-8 flex-1 rounded-[5px] px-2 text-[13px] font-medium transition-colors",
      active ? "bg-[#3a3a42] text-foreground" : "text-muted-foreground hover:bg-white/7 hover:text-foreground"
    )
  const segments = "flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]"
  const accent = "bg-(--mod) text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"

  if (!atlas) {
    return (
      <div
        {...dropProps}
        className={cn("flex flex-col items-start gap-4 rounded-lg bg-card p-6 ring-1 ring-border transition-shadow", dragging && "ring-2 ring-(--mod)")}
      >
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="text-base font-semibold">Choose a picture or GIF</h2>
          <p className="text-sm/relaxed text-muted-foreground">
            PNG, JPG, WebP or GIF. Pictures with see-through backgrounds look best, as the game's own text does. A GIF plays
            from the moment the crit pops up until it fades away. Everything happens in this browser: nothing is uploaded.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button className={cn("h-9 px-4", accent)} onClick={() => fileInput.current?.click()} disabled={status.kind === "loading"}>
            Choose a picture
          </Button>
          <span className="text-sm text-muted-foreground">or drop one here</span>
        </div>
        {picker}
        {status.kind === "loading" && <p className="text-sm text-muted-foreground">{status.text}</p>}
        {status.kind === "error" && <p className="text-sm text-[#f87171]">{status.text}</p>}
      </div>
    )
  }

  const moving = animated(atlas)
  const life = lifetime(atlas, look)
  const gif = moving ? gifSeconds(atlas) : 0
  const offLength = moving && Math.abs(life - gif) > 0.01
  const particles = needsParticles(atlas, look)
  const blocked = particles && !pcf
  const setLookPart = (part: Partial<Look>) => setLook((l) => ({ ...l, ...part }))

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <section {...dropProps} className={cn("flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border", dragging && "ring-2 ring-(--mod)")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 truncate text-sm font-medium" title={name}>
              {name}
              <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">
                {atlas.source.width} × {atlas.source.height}
                {moving && ` · ${atlas.source.frames} frames · ${fmtSeconds(gif)}`}
              </span>
            </p>
            <button
              type="button"
              className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              onClick={() => fileInput.current?.click()}
            >
              Choose another picture
            </button>
          </div>
          {picker}
          <Preview atlas={atlas} look={look} />
          {status.kind === "loading" && <p className="text-sm text-muted-foreground">{status.text}</p>}
          {status.kind === "error" && <p className="text-sm text-[#f87171]">{status.text}</p>}
          {moving && atlas.source.frames > atlas.cells.length && (
            <p className="text-xs/relaxed text-muted-foreground">
              It has {atlas.source.frames} frames; {atlas.cells.length} are kept, each shown for as long as the ones it stands in
              for, so it plays just as long.
            </p>
          )}
        </section>

        <div className="grid grid-cols-1 gap-4 @2xl/main:grid-cols-2">
          <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
            <p className={label}>Picture</p>
            <div className={segments} role="group" aria-label="Fit">
              {FITS.map((f) => (
                <button key={f.id} type="button" aria-pressed={look.fit === f.id} className={segment(look.fit === f.id)} onClick={() => setFit(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
            <Slider
              name="Size"
              value={look.size}
              min={SIZE.min}
              max={SIZE.max}
              step={0.05}
              reset={1}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(size) => setLookPart({ size })}
            />
            <p className="text-xs/relaxed text-muted-foreground">
              100% is the game's text: {GAME.radius * 2} units across, a little narrower than a player. The dashed square in
              the preview shows it.
            </p>
            <p className={label}>Mini-crits</p>
            <div className={segments} role="group" aria-label="Mini-crits">
              {MINIS.map((m) => (
                <button key={m.id} type="button" aria-pressed={look.mini === m.id} className={segment(look.mini === m.id)} onClick={() => setLookPart({ mini: m.id })}>
                  {m.label}
                </button>
              ))}
            </div>
            <p className="text-xs/relaxed text-muted-foreground">
              {look.mini === "game"
                ? "Mini-crits keep saying \"MINI CRIT!!\"."
                : look.mini === "same"
                  ? "Mini-crits show your picture too, two thirds the size, as the game's are."
                  : "Mini-crits show your picture two thirds the size, tinted yellow fading to red, as the game colours its own."}
            </p>
          </section>

          <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
            <p className={label}>Timing</p>
            <Slider
              name="Shows for"
              value={life}
              min={SECONDS.min}
              max={SECONDS.max}
              step={0.05}
              reset={moving ? gif : GAME.seconds}
              format={fmtSeconds}
              onChange={(seconds) => setLookPart({ seconds })}
            />
            <div className="flex flex-wrap gap-2">
              {moving && (
                <Button variant="secondary" className="bg-[#29292f]" onClick={() => setLookPart({ seconds: null })} disabled={!offLength}>
                  The GIF's length
                </Button>
              )}
              <Button
                variant="secondary"
                className="bg-[#29292f]"
                onClick={() => setLookPart({ seconds: moving ? GAME.seconds : null })}
                disabled={Math.abs(life - GAME.seconds) < 0.01}
              >
                The game's {GAME.seconds} s
              </Button>
            </div>
            {offLength && (
              <>
                <div className={segments} role="group" aria-label="When it's not the GIF's length">
                  <button type="button" aria-pressed={look.overrun === "stretch"} className={segment(look.overrun === "stretch")} onClick={() => setLookPart({ overrun: "stretch" })}>
                    {life > gif ? "Slow it down" : "Speed it up"}
                  </button>
                  <button type="button" aria-pressed={look.overrun === "loop"} className={segment(look.overrun === "loop")} onClick={() => setLookPart({ overrun: "loop" })}>
                    {life > gif ? "Loop it" : "Cut it short"}
                  </button>
                </div>
                <p className="text-xs/relaxed text-muted-foreground">
                  {look.overrun === "stretch"
                    ? `The GIF plays once at ${(gif / life).toFixed(2)}× speed.`
                    : life > gif
                      ? `The GIF plays at its own speed, ${(life / gif).toFixed(1)} times over.`
                      : `The GIF plays at its own speed and stops ${fmtSeconds(gif - life)} before its end.`}
                </p>
              </>
            )}
            <p className={label}>Fade out</p>
            <div className={segments} role="group" aria-label="Fade out">
              {FADES.map((f) => (
                <button key={f.id} type="button" aria-pressed={look.fade === f.id} className={segment(look.fade === f.id)} onClick={() => setLookPart({ fade: f.id })}>
                  {f.label}
                </button>
              ))}
            </div>
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5 accent-(--mod)" checked={look.rise} onChange={(e) => setLookPart({ rise: e.target.checked })} />
              <span>
                Float up
                <span className="block text-xs text-muted-foreground">Rises {GAME.rise} units over its life, as the game's does.</span>
              </span>
            </label>
          </section>
        </div>
      </div>

      <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
        <p className={label}>Download</p>
        <code className="flex flex-col gap-1 rounded-md bg-[#151518] p-2 text-[11px] break-all ring-1 ring-[#323239]">
          <span>materials/effects/crit.vtf</span>
          <span>materials/effects/crit.vmt</span>
          {particles && <span>{PCF_PATH}</span>}
        </code>
        <p className="text-xs/relaxed text-muted-foreground">
          {moving
            ? `${atlas.cells.length} frames in one ${atlas.width} × ${atlas.height} texture, shown over ${fmtSeconds(life)}.`
            : `One ${atlas.width} × ${atlas.height} texture${particles ? `, shown for ${fmtSeconds(life)}` : ""}.`}
          {built && ` ${fmtSize(built.vpk.length)}.`}
        </p>

        {blocked && (
          <div className="flex flex-col gap-2 rounded-md bg-[#151518] p-3 ring-1 ring-[#323239]">
            <p className="text-xs/relaxed text-muted-foreground">
              {moving ? "A GIF" : "These settings"} also change{moving ? "s" : ""} the crit particle, and that file comes from your
              own game: pick the <code>tf</code> folder, usually{" "}
              <code>C:\Program Files (x86)\Steam\steamapps\common\Team Fortress 2\tf</code> or{" "}
              <code>~/.local/share/Steam/steamapps/common/Team Fortress 2/tf</code>. Your browser will ask to "upload" it:
              that only lets this page read it, and nothing leaves your computer.
            </p>
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => folderInput.current?.click()} disabled={folderStatus.kind === "loading"}>
              Choose the tf folder
            </Button>
            {folderStatus.kind === "loading" && <p className="text-xs text-muted-foreground">{folderStatus.text}</p>}
            {folderStatus.kind === "error" && <p className="text-xs text-[#f87171]">{folderStatus.text}</p>}
          </div>
        )}
        <input
          ref={folderInput}
          type="file"
          className="hidden"
          {...({ webkitdirectory: "", directory: "" } as object)}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ""
            if (files.length) openFolder(lookupFromFiles(files))
          }}
        />

        <Button className={cn("h-9", accent)} onClick={make} disabled={blocked || making || status.kind === "loading"}>
          <DownloadSimpleIcon />
          {making ? "Making it…" : `Download ${VPK_NAME}`}
        </Button>

        <ol className="flex list-decimal flex-col gap-1 pl-4 text-xs/relaxed text-muted-foreground">
          <li>
            Put it in <code>tf/custom</code>, and take out any other crit text mod: only one of them can win.
          </li>
          <li>Restart TF2: it reads particles and textures when it starts.</li>
          <li>Crit someone, or ask a friend to crit you on a local server.</li>
        </ol>
      </section>
    </div>
  )
}

function Slider(props: {
  name: string
  value: number
  min: number
  max: number
  step: number
  reset: number
  format: (v: number) => string
  onChange: (v: number) => void
}) {
  const { name, value, min, max, step, reset, format, onChange } = props
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px]">{name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{format(value)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        onDoubleClick={() => onChange(reset)}
        className="w-full accent-(--mod)"
        aria-label={name}
      />
    </div>
  )
}

/**
 * The crit as the game plays it, over and over: popping in at twice its size,
 * the GIF's frames picked as the game picks them, floating up, fading.
 * A stand-in player for scale, and a dashed square the size of the game's text.
 */
function Preview({ atlas, look }: { atlas: Atlas; look: Look }) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const [time, setTime] = React.useState(0)
  const life = lifetime(atlas, look)
  const shown = React.useMemo(() => timeline(atlas, look), [atlas, look])
  const sheet = React.useMemo(() => {
    const c = document.createElement("canvas")
    c.width = atlas.width
    c.height = atlas.height
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(atlas.rgba), atlas.width, atlas.height), 0, 0)
    return c
  }, [atlas])

  React.useEffect(() => {
    const start = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const el = canvas.current
      if (el) {
        const t = ((now - start) / 1000) % (life + GAP)
        draw(el, t)
        setTime(t)
      }
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, shown, life, look])

  function draw(el: HTMLCanvasElement, t: number) {
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(el.clientWidth * dpr)
    const h = Math.round(el.clientHeight * dpr)
    if (el.width !== w || el.height !== h) {
      el.width = w
      el.height = h
    }
    const ctx = el.getContext("2d")!
    ctx.clearRect(0, 0, w, h)
    // World units to pixels: room for a player, the rise and the biggest pop.
    const radius = GAME.radius * look.size
    const head = 76
    const spawn = head + 24
    const top = spawn + GAME.rise + radius * 2 + 10
    // From the shoulders up: the crit is small next to a whole player.
    const bottom = head - 34
    const unit = h / (top - bottom)
    const cx = w / 2
    const y = (z: number) => h - (z - bottom) * unit

    // The stand-in player.
    ctx.fillStyle = "rgba(20, 20, 24, 0.55)"
    ctx.beginPath()
    ctx.roundRect(cx - 14 * unit, y(head - 12), 28 * unit, (head - 12 - bottom) * unit + 8 * unit, 8 * unit)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx, y(head - 6), 7 * unit, 0, Math.PI * 2)
    ctx.fill()

    // The game's text size, where it appears.
    ctx.setLineDash([4 * dpr, 4 * dpr])
    ctx.strokeStyle = "rgba(255, 255, 255, 0.28)"
    ctx.lineWidth = dpr
    ctx.strokeRect(cx - GAME.radius * unit, y(spawn + GAME.radius), GAME.radius * 2 * unit, GAME.radius * 2 * unit)
    ctx.setLineDash([])

    if (t >= life) return
    const x = t / life
    const fade = fadeTimes(look.fade, life)
    let alpha = 1
    if (x > fade.start) alpha = 1 + (fade.alpha - 1) * spline(fade.end > fade.start ? Math.min(1, (x - fade.start) / (fade.end - fade.start)) : 1)
    const pop = popEnd(life)
    const scale = x < pop ? 2 - spline(x / pop) : 1
    const z = spawn + 0.5 * gravity(life, look.rise) * t * t
    const r = radius * scale * unit
    const cell = atlas.cells[cellAt(shown, t, life)]
    ctx.globalAlpha = Math.max(0, alpha)
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(sheet, cell.x, cell.y, atlas.cell, atlas.cell, cx - r, y(z) - r, r * 2, r * 2)
    ctx.globalAlpha = 1
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative w-full overflow-hidden rounded-md bg-[linear-gradient(180deg,#46525c_0%,#5b6670_60%,#4a4a3e_62%,#3b3a31_100%)]" style={{ aspectRatio: "16 / 9" }}>
        <canvas ref={canvas} className="absolute inset-0 block size-full" aria-label="Crit preview" />
      </div>
      <div className="flex items-center gap-3">
        <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-[#151518] ring-1 ring-[#323239]">
          <div className="absolute inset-y-0 left-0 rounded-full bg-(--mod)" style={{ width: `${Math.min(1, time / life) * 100}%` }} />
        </div>
        <span className="w-24 text-right text-xs text-muted-foreground tabular-nums">
          {fmtSeconds(Math.min(time, life))} / {fmtSeconds(life)}
        </span>
      </div>
    </div>
  )
}
