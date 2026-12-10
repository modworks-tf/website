import * as React from "react"
import { Button } from "@/components/ui/button"
import { DownloadSimpleIcon, PlusIcon } from "@/components/ui/icons"
import { decodeDxt } from "@/lib/dxt"
import { isGif, readGifInfo } from "@/lib/gif"
import { cn } from "@/lib/utils"
import { makeZip } from "@/lib/zip"
import {
  build,
  cleanName,
  dims,
  distanceOf,
  EYE,
  fileBytes,
  fits,
  FPS,
  frameCount,
  gifSeconds,
  levelAt,
  levelCount,
  LIMIT,
  METRES,
  pickSize,
  PLAYER,
  prepareStage,
  readGif,
  readStill,
  REFERENCE_SCREEN,
  screenPixels,
  SETTINGS,
  SIZES,
  SPRAY_UNITS,
  stageLevels,
  uiVmt,
  usesMipmaps,
  vmt,
  type Built,
  type Fit,
  type Format,
  type Settings,
  type Size,
  type Source,
  type Stage,
  type Timing,
} from "./spray/build"

/**
 * The Spray Maker: a picture or GIF as a TF2 spray, with more pictures that
 * take over as you move away (a fading spray). Previewed on a wall at any
 * distance, as a card picks the mipmap, and downloaded as the VTF and the
 * materials the game makes when it imports one. Everything happens in the
 * browser. Hydrated (client:load).
 */

const STORE = "modworks:spray"
const ACCEPT = "image/*,.gif,.png,.jpg,.jpeg,.webp,.bmp"
const MAX_FILE = 60 * 1024 * 1024
const MAX_STAGES = 4
/** The preview's distances, in units: from against the wall to across a big room. */
const NEAR = 24
const FAR = 3000
const SCREENS = [720, 1080, 1440, 2160]

type Status = { kind: "idle" } | { kind: "loading"; text: string } | { kind: "error"; text: string }

const FORMATS: { id: Format; label: string; note: string }[] = [
  { id: "dxt1", label: "DXT1", note: "Smallest, so the most pixels and frames. Edges are see-through or not, nothing between." },
  { id: "dxt5", label: "DXT5", note: "Twice the size of DXT1, with smooth see-through edges and shadows." },
  { id: "bgra8888", label: "BGRA8888", note: "Uncompressed: every colour exact, eight times the size of DXT1." },
]
const FITS: { id: Fit; label: string }[] = [
  { id: "contain", label: "Whole picture" },
  { id: "cover", label: "Fill the square" },
]
const TIMINGS: { id: Timing; label: string }[] = [
  { id: "real", label: "Its own speed" },
  { id: "every", label: "Every frame" },
]

const fmtSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const fmtMetres = (units: number) => `${(units * METRES).toFixed(units * METRES < 10 ? 1 : 0)} m`
const nextFrame = () => new Promise((r) => setTimeout(r, 30))
const toSlider = (d: number) => (Math.log(d / NEAR) / Math.log(FAR / NEAR)) * 1000
const fromSlider = (v: number) => NEAR * (FAR / NEAR) ** (v / 1000)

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

function describe(source: Source) {
  if (source.kind === "empty") return "Nothing: see-through"
  if (source.kind === "still") return `${source.width} × ${source.height}`
  return `${source.width} × ${source.height} · ${source.delays.length} frames · ${gifSeconds(source.delays).toFixed(1)} s`
}

export function SprayMaker() {
  const [status, setStatus] = React.useState<Status>({ kind: "idle" })
  const [stages, setStages] = React.useState<Stage[]>([])
  const [fit, setFitState] = React.useState<Fit>("contain")
  const [timing, setTimingState] = React.useState<Timing>("real")
  const [settings, setSettings] = React.useState<Settings>(SETTINGS)
  const [name, setName] = React.useState("spray")
  const [built, setBuilt] = React.useState<Built | null>(null)
  const [building, setBuilding] = React.useState(false)
  const [dragging, setDragging] = React.useState<number | null>(null)
  /** Off, the spray is the first picture alone; the others wait, in case it's turned back on. */
  const [proximity, setProximity] = React.useState(false)
  /** The + card, open on its two choices. */
  const [adding, setAdding] = React.useState(false)
  /** Where the preview should go: a mipmap level, and a count so the same one twice still moves it. */
  const [goTo, setGoTo] = React.useState<{ level: number; n: number } | null>(null)
  const fileInput = React.useRef<HTMLInputElement>(null)
  /** Which stage the picker fills: an index, or stages.length for a new one. */
  const target = React.useRef(0)
  const nextId = React.useRef(1)

  React.useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "null")
      // The format and mipmaps carry over; the size starts at Auto for each picture.
      if (saved?.settings) setSettings({ ...SETTINGS, ...saved.settings, size: "auto" })
      if (saved?.fit) setFitState(saved.fit)
      if (saved?.timing) setTimingState(saved.timing)
    } catch {}
  }, [])
  React.useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ settings, fit, timing }))
    } catch {}
  }, [settings, fit, timing])

  const active = React.useMemo(() => (proximity ? stages : stages.slice(0, 1)), [stages, proximity])
  const size = active.length ? pickSize(active, settings) : null

  // Every change makes the texture again, a moment later, for the preview and the download.
  React.useEffect(() => {
    if (!active.length || !size) {
      setBuilt(null)
      return
    }
    let cancelled = false
    setBuilding(true)
    const timer = setTimeout(() => {
      try {
        const made = build(active, settings, size)
        if (!cancelled) setBuilt(made)
      } catch (error) {
        if (!cancelled) setStatus({ kind: "error", text: `Couldn't make the spray: ${(error as Error).message}` })
      }
      if (!cancelled) setBuilding(false)
    }, 60)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [active, settings, size])

  async function readSource(file: File): Promise<Source> {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (isGif(bytes) && readGifInfo(bytes).delays.length > 1) return readGif(bytes)
    return readStill(file)
  }

  /** A default start for a new stage: about 7 m, or four times as far as the one before. */
  function defaultDistance(list: Stage[]) {
    return list.length > 1 ? list[list.length - 1].distance * 4 : 360
  }

  async function open(file: File, index: number) {
    if (file.size > MAX_FILE) {
      setStatus({ kind: "error", text: `That file is ${fmtSize(file.size)}. Pick one under ${fmtSize(MAX_FILE)}.` })
      return
    }
    setStatus({ kind: "loading", text: `Reading ${file.name}…` })
    await nextFrame()
    try {
      const source = await readSource(file)
      const prepared = prepareStage(source, fit, timing)
      setStages((list) => {
        const stage: Stage = {
          id: list[index]?.id ?? nextId.current++,
          name: file.name,
          source,
          prepared,
          distance: list[index]?.distance ?? (index === 0 ? 0 : defaultDistance(list)),
        }
        const next = [...list]
        next[index] = stage
        return next
      })
      if (index === 0) setName(cleanName(file.name))
      setStatus({ kind: "idle" })
    } catch (error) {
      setStatus({ kind: "error", text: `Couldn't read that picture (${(error as Error).message}). Try a PNG, JPG, WebP or GIF.` })
    }
  }

  /** Another stage with the last one's picture, to start from. */
  function addSame() {
    setStages((list) => {
      const last = list[list.length - 1]
      return [...list, { ...last, id: nextId.current++, distance: defaultDistance(list) }]
    })
    setAdding(false)
  }

  /** A see-through stage: the spray disappears from its distance on. */
  function addNothing() {
    const source: Source = { kind: "empty" }
    setStages((list) => [...list, { id: nextId.current++, name: "Nothing", source, prepared: prepareStage(source, fit, timing), distance: defaultDistance(list) }])
    setAdding(false)
  }

  async function reprepare(nextFit: Fit, nextTiming: Timing) {
    setFitState(nextFit)
    setTimingState(nextTiming)
    if (!stages.length) return
    setStatus({ kind: "loading", text: "Redrawing…" })
    await nextFrame()
    setStages((list) => list.map((s) => ({ ...s, prepared: prepareStage(s.source, nextFit, nextTiming) })))
    setStatus({ kind: "idle" })
  }

  function pick(index: number) {
    setAdding(false)
    target.current = index
    fileInput.current?.click()
  }

  // In development, a way in for automated checks, which can't use file pickers.
  React.useEffect(() => {
    if (import.meta.env.DEV) (window as any).__sprayOpen = open
  })

  function download(kind: "zip" | "vtf") {
    if (!built) return
    const file = cleanName(name)
    if (kind === "vtf") return save(new Blob([built.vtf as BlobPart]), `${file}.vtf`)
    const readme = [
      `${file}: a TF2 spray made with modworks.tf's Spray Maker.`,
      ``,
      `1. Put the materials folder in Team Fortress 2/tf, so the files land in`,
      `   tf/materials/vgui/logos.`,
      `2. In TF2, open Options > Multiplayer and pick "${file}" as your spray.`,
      `3. Spray it (T by default).`,
      ``,
      `Or skip the folder: Options > Multiplayer > Import Spray, and pick ${file}.vtf.`,
      ``,
    ]
    save(
      makeZip([
        { name: `materials/vgui/logos/${file}.vtf`, data: built.vtf },
        { name: `materials/vgui/logos/${file}.vmt`, data: vmt(file) },
        { name: `materials/vgui/logos/ui/${file}.vmt`, data: uiVmt(file) },
        { name: `README.txt`, data: readme.join("\r\n") },
      ]),
      `${file}.zip`
    )
  }

  const dropProps = (index: number) => ({
    onDragOver: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(index)
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(null)
    },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(null)
      const dropped = event.dataTransfer.files?.[0]
      if (dropped) open(dropped, index)
    },
  })
  const picker = (
    <input
      ref={fileInput}
      type="file"
      accept={ACCEPT}
      className="hidden"
      onChange={(event) => {
        const picked = event.target.files?.[0]
        event.target.value = ""
        if (picked) open(picked, target.current)
      }}
    />
  )

  const label = "text-xs font-medium text-[#74747c]"
  const segment = (active: boolean) =>
    cn(
      "h-8 flex-1 rounded-[5px] px-2 text-[13px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-35",
      active ? "bg-[#3a3a42] text-foreground" : "text-muted-foreground hover:bg-white/7 hover:text-foreground"
    )
  const segments = "flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]"
  const accent = "bg-(--mod) text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"
  const statusLine =
    (status.kind === "loading" && <p className="text-sm text-muted-foreground">{status.text}</p>) ||
    (status.kind === "error" && <p className="text-sm text-[#f87171]">{status.text}</p>)

  if (!stages.length) {
    return (
      <div
        {...dropProps(0)}
        className={cn("flex flex-col items-start gap-4 rounded-lg bg-card p-6 ring-1 ring-border transition-shadow", dragging !== null && "ring-2 ring-(--mod)")}
      >
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="text-base font-semibold">Choose a picture or GIF</h2>
          <p className="text-sm/relaxed text-muted-foreground">
            PNG, JPG, WebP or GIF. A GIF becomes an animated spray. You can turn it into a proximity spray afterwards, with
            other pictures for further away. Everything happens in this browser: nothing is uploaded.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button className={cn("h-9 px-4", accent)} onClick={() => pick(0)} disabled={status.kind === "loading"}>
            Choose a picture
          </Button>
          <span className="text-sm text-muted-foreground">or drop one here</span>
        </div>
        {picker}
        {statusLine}
      </div>
    )
  }

  const frames = frameCount(active)
  const mips = usesMipmaps(active, settings)
  const anyGif = active.some((s) => s.source.kind === "gif")
  const [, texHeight] = dims(size ?? 512)
  const texLevels = mips ? levelCount(texHeight, texHeight) : 1
  const starts = stageLevels(active, texHeight, texLevels)
  /** Levels worth starting a stage at: down to 8 pixels. */
  const choosable = Array.from({ length: Math.max(0, texLevels - 1) }, (_, i) => i + 1).filter((l) => texHeight >> l >= 8)
  const bytes = size ? fileBytes(size, frames, settings.format, mips) : 0
  const setPart = (part: Partial<Settings>) => setSettings((s) => ({ ...s, ...part }))
  const link = "text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"

  /** A typed distance: snapped to a mipmap level, and the preview taken there if asked. */
  function setStageDistance(id: number, units: number, jump: boolean) {
    if (!(units > 0)) return
    const level = Math.min(texLevels - 1, Math.max(1, Math.round(levelAt(units, texHeight, REFERENCE_SCREEN))))
    const distance = distanceOf(level, texHeight, REFERENCE_SCREEN)
    const next = stages.map((s) => (s.id === id ? { ...s, distance } : s))
    if (stages.some((s) => s.id === id && s.distance !== distance)) setStages(next)
    if (!jump) return
    const shown = stageLevels(next, texHeight, texLevels)[next.findIndex((s) => s.id === id)]
    if (shown >= 0) setGoTo((g) => ({ level: shown, n: (g?.n ?? 0) + 1 }))
  }

  const first = stages[0]
  const singleCard = (
    <div
      {...dropProps(0)}
      className={cn("flex items-center gap-3 rounded-md bg-[#151518] p-3 ring-1 ring-[#323239]", dragging === 0 && "ring-2 ring-(--mod)")}
    >
      <Thumb stage={first} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={first.name}>
          {first.name}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {describe(first.source)}
          {first.source.kind === "gif" && ` → ${first.prepared.frames.length} spray frames`}
        </p>
      </div>
      <button type="button" className={cn(link, "shrink-0 text-xs")} onClick={() => pick(0)}>
        Choose another
      </button>
    </div>
  )

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
      {picker}
      <div className="flex min-w-0 flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          {built ? (
            <Preview built={built} stages={active} proximity={proximity} goTo={goTo} />
          ) : (
            <div className="grid aspect-video place-items-center rounded-md bg-[#151518] text-sm text-muted-foreground ring-1 ring-[#323239]">
              {size ? "Making the spray…" : "Too big for a spray: see Size."}
            </div>
          )}
          {statusLine}
        </section>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <div className="flex items-baseline justify-between gap-2">
            <p className={label}>{proximity ? "Pictures, nearest first" : "Picture"}</p>
            {proximity && <p className="text-xs text-muted-foreground">Distances in units, on a 1080p screen</p>}
          </div>

          {proximity ? (
            <>
              <div className="flex flex-wrap gap-3">
                {stages.map((stage, i) => (
                  <div
                    key={stage.id}
                    {...dropProps(i)}
                    className={cn("flex w-36 flex-col gap-2 rounded-md bg-[#151518] p-2 ring-1 ring-[#323239]", dragging === i && "ring-2 ring-(--mod)")}
                  >
                    <Thumb stage={stage} className="aspect-square w-full" />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <p className="truncate text-xs font-medium" title={stage.name}>
                        {stage.name}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground tabular-nums">{describe(stage.source)}</p>
                    </div>
                    {i === 0 ? (
                      <p className="text-[11px] text-muted-foreground">Up close</p>
                    ) : (
                      <DistanceInput
                        value={starts[i] >= 0 ? Math.round(distanceOf(starts[i], texHeight, REFERENCE_SCREEN)) : null}
                        onCommit={(units, jump) => setStageDistance(stage.id, units, jump)}
                      />
                    )}
                    <div className="mt-auto flex gap-3 text-[11px]">
                      <button type="button" className={link} onClick={() => pick(i)}>
                        Replace
                      </button>
                      {i > 0 && (
                        <button type="button" className={link} onClick={() => setStages((list) => list.filter((s) => s.id !== stage.id))}>
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {stages.length < MAX_STAGES && (
                  <div
                    {...dropProps(stages.length)}
                    className={cn(
                      "flex min-h-56 w-36 flex-col rounded-md border-2 border-dashed border-[#3a3a42] transition-colors",
                      dragging === stages.length && "border-(--mod)",
                      !adding && "hover:border-[#55555e]"
                    )}
                  >
                    {adding ? (
                      <div className="flex flex-1 flex-col justify-center gap-2 p-2">
                        <Button variant="secondary" className="h-auto bg-[#29292f] py-2 text-xs whitespace-normal" onClick={addSame}>
                          Same image
                        </Button>
                        <Button
                          variant="secondary"
                          className="h-auto bg-[#29292f] py-2 text-xs whitespace-normal"
                          onClick={() => pick(stages.length)}
                          disabled={status.kind === "loading"}
                        >
                          Upload an image or GIF
                        </Button>
                        <Button variant="secondary" className="h-auto bg-[#29292f] py-2 text-xs whitespace-normal" onClick={addNothing}>
                          Nothing: hide it
                        </Button>
                        <button type="button" className={cn(link, "text-[11px]")} onClick={() => setAdding(false)}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="flex flex-1 flex-col items-center justify-center gap-2 text-[#74747c] hover:text-muted-foreground"
                        onClick={() => setAdding(true)}
                        aria-label="Add a picture for further away"
                      >
                        <PlusIcon className="size-6" />
                        <span className="text-[11px]">Further away</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              <p className="text-xs/relaxed text-muted-foreground">
                Type where each picture takes over and press Enter to stand there. Distances snap to the spray's mipmap levels, each
                twice as far as the last
                {choosable.length > 0 &&
                  ` (${choosable
                    .slice(0, 5)
                    .map((l) => Math.round(distanceOf(l, texHeight, REFERENCE_SCREEN)))
                    .join(", ")} … at ${dims(size ?? 512).join(" × ")})`}
                , and depend on each player's screen: twice as far at 4K as at 1080p.
              </p>
            </>
          ) : (
            singleCard
          )}

          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 accent-(--mod)" checked={proximity} onChange={(e) => setProximity(e.target.checked)} />
            <span>
              Proximity spray
              <span className="block text-xs text-muted-foreground">Show a different picture when players are further away.</span>
            </span>
          </label>
        </section>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Fit</p>
          <div className={segments} role="group" aria-label="Fit">
            {FITS.map((f) => (
              <button key={f.id} type="button" aria-pressed={fit === f.id} className={segment(fit === f.id)} onClick={() => reprepare(f.id, timing)}>
                {f.label}
              </button>
            ))}
          </div>
          {anyGif && (
            <>
              <p className={label}>GIF speed</p>
              <div className={segments} role="group" aria-label="GIF speed">
                {TIMINGS.map((t) => (
                  <button key={t.id} type="button" aria-pressed={timing === t.id} className={segment(timing === t.id)} onClick={() => reprepare(fit, t.id)}>
                    {t.label}
                  </button>
                ))}
              </div>
              <p className="text-xs/relaxed text-muted-foreground">
                {timing === "real"
                  ? `Sprays play at ${FPS} frames a second, so the GIF is sampled every ${1 / FPS} s to keep its speed.`
                  : `Every frame of the GIF, played at the spray's ${FPS} frames a second: slower or faster than the GIF.`}
              </p>
            </>
          )}
          <p className={label}>Format</p>
          <div className={segments} role="group" aria-label="Format">
            {FORMATS.map((f) => (
              <button key={f.id} type="button" aria-pressed={settings.format === f.id} className={segment(settings.format === f.id)} onClick={() => setPart({ format: f.id })}>
                {f.label}
              </button>
            ))}
          </div>
          <p className="text-xs/relaxed text-muted-foreground">{FORMATS.find((f) => f.id === settings.format)!.note}</p>
          <p className={label}>Size</p>
          <div className={cn(segments, "flex-wrap")} role="group" aria-label="Size">
            <button type="button" aria-pressed={size !== settings.size} className={segment(size !== settings.size)} onClick={() => setPart({ size: "auto" })}>
              Auto
            </button>
            {SIZES.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={size === settings.size && size === s}
                disabled={!fits(s, frames, settings.format, mips)}
                className={segment(size === settings.size && size === s)}
                onClick={() => setPart({ size: s as Size })}
              >
                {s}
              </button>
            ))}
          </div>
          <p className="text-xs/relaxed text-muted-foreground">
            {size
              ? `${dims(size).join(" × ")}${frames > 1 ? `, ${frames} frames` : ""}. Bigger sizes don't fit in 512 KB${frames > 1 ? " with this many frames" : ""}${mips ? " and mipmaps" : ""}.`
              : `${frames} frames don't fit in 512 KB even at 32 × 32. Use a shorter GIF, or "Its own speed" for fewer frames.`}
          </p>
          {!proximity && (
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5 accent-(--mod)" checked={settings.mipmaps} onChange={(e) => setPart({ mipmaps: e.target.checked })} />
              <span>
                Mipmaps
                <span className="block text-xs text-muted-foreground">
                  Smaller copies for further away, so it doesn't shimmer. A third bigger: off, a still picture can be 1024 × 1020.
                </span>
              </span>
            </label>
          )}
        </section>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Download</p>
          <label className="flex flex-col gap-1 text-[13px]">
            Spray name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => setName(cleanName(name))}
              className="h-8 rounded-md bg-[#151518] px-2 text-[13px] ring-1 ring-[#323239] outline-none focus:ring-(--mod)"
              spellCheck={false}
            />
          </label>
          {size && (
            <div className="flex flex-col gap-1">
              <div className="relative h-1.5 overflow-hidden rounded-full bg-[#151518] ring-1 ring-[#323239]">
                <div className="absolute inset-y-0 left-0 rounded-full bg-(--mod)" style={{ width: `${Math.min(1, bytes / LIMIT) * 100}%` }} />
              </div>
              <p className="text-xs text-muted-foreground tabular-nums">
                {fmtSize(bytes)} of 512 KB · {dims(size).join(" × ")} {FORMATS.find((f) => f.id === settings.format)!.label}
                {frames > 1 && ` · ${frames} frames`}
                {mips && ` · ${texLevels} mip levels`}
              </p>
            </div>
          )}
          <code className="flex flex-col gap-1 rounded-md bg-[#151518] p-2 text-[11px] break-all ring-1 ring-[#323239]">
            <span>materials/vgui/logos/{cleanName(name)}.vtf</span>
            <span>materials/vgui/logos/{cleanName(name)}.vmt</span>
            <span>materials/vgui/logos/ui/{cleanName(name)}.vmt</span>
          </code>
          <Button className={cn("h-9", accent)} onClick={() => download("zip")} disabled={!built || building}>
            <DownloadSimpleIcon />
            {building ? "Making it…" : `Download ${cleanName(name)}.zip`}
          </Button>
          <Button variant="secondary" className="bg-[#29292f]" onClick={() => download("vtf")} disabled={!built || building}>
            Just the .vtf
          </Button>
          <ol className="flex list-decimal flex-col gap-1 pl-4 text-xs/relaxed text-muted-foreground">
            <li>
              Put the zip's <code>materials</code> folder in <code>Team Fortress 2/tf</code>.
            </li>
            <li>
              In TF2, open Options → Multiplayer and pick <span className="text-foreground">{cleanName(name)}</span> as your spray.
              (Or use Import Spray there with the .vtf.)
            </li>
            <li>Spray it: T by default.</li>
          </ol>
        </section>
      </div>
    </div>
  )
}

/** Where a picture takes over, typed in units: Enter stands the preview there, leaving the field keeps it. */
function DistanceInput({ value, onCommit }: { value: number | null; onCommit: (units: number, jump: boolean) => void }) {
  const [draft, setDraft] = React.useState(value == null ? "" : String(value))
  React.useEffect(() => setDraft(value == null ? "" : String(value)), [value])
  const commit = (jump: boolean) => {
    const units = Number(draft)
    if (draft.trim() && units > 0) onCommit(units, jump)
    else setDraft(value == null ? "" : String(value))
  }
  return (
    <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
      From
      <span className="flex items-center gap-1.5">
        <input
          type="number"
          inputMode="numeric"
          min={1}
          value={draft}
          placeholder="—"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              commit(true)
            }
          }}
          className="h-7 w-full min-w-0 rounded-md bg-[#1d1d22] px-2 text-xs text-foreground tabular-nums ring-1 ring-[#323239] outline-none focus:ring-(--mod) [&::-webkit-inner-spin-button]:appearance-none"
          aria-label="Takes over from, in units"
        />
        units
      </span>
      <span className="tabular-nums">{value == null ? <span className="text-[#f87171]">Too far: never shows</span> : `≈ ${fmtMetres(value)}`}</span>
    </label>
  )
}

/** A stage's first frame, small, on a checkerboard so see-through parts show. */
function Thumb({ stage, className }: { stage: Stage; className?: string }) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const { side, frames } = stage.prepared
    const ctx = el.getContext("2d")!
    ctx.clearRect(0, 0, el.width, el.height)
    if (stage.source.kind === "empty") return
    const c = document.createElement("canvas")
    c.width = c.height = side
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(frames[0]), side, side), 0, 0)
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(c, 0, 0, el.width, el.height)
  }, [stage])
  return (
    <canvas
      ref={ref}
      width={256}
      height={256}
      className={cn(
        "shrink-0 rounded bg-[conic-gradient(#2a2a30_25%,#1e1e23_0_50%,#2a2a30_0_75%,#1e1e23_0)] bg-size-[12px_12px] ring-1 ring-[#323239]",
        className ?? "size-12"
      )}
    />
  )
}

/** Decodes the built texture's images as the game will see them, one canvas each, as they're asked for. */
function useLevels(built: Built) {
  return React.useMemo(() => {
    const cache = new Map<string, HTMLCanvasElement>()
    return (level: number, frame: number) => {
      const key = `${level}:${frame}`
      let c = cache.get(key)
      if (!c) {
        const [w, h] = built.sizes[level]
        const data = built.levels[level][frame]
        let rgba: Uint8ClampedArray<ArrayBuffer>
        if (built.format === "bgra8888") {
          rgba = new Uint8ClampedArray(data.length)
          for (let i = 0; i < data.length; i += 4) {
            rgba[i] = data[i + 2]
            rgba[i + 1] = data[i + 1]
            rgba[i + 2] = data[i]
            rgba[i + 3] = data[i + 3]
          }
        } else rgba = decodeDxt(data, w, h, built.format)
        c = document.createElement("canvas")
        c.width = w
        c.height = h
        c.getContext("2d")!.putImageData(new ImageData(rgba, w, h), 0, 0)
        cache.set(key, c)
      }
      return c
    }
  }, [built])
}

/**
 * The spray on a wall, seen from a distance, as the game draws it: 64 units
 * across, from the mipmap level its size on screen calls for, blended with
 * the next as trilinear filtering does, playing at 5 frames a second. The
 * view is a whole screen of the chosen height at TF2's default field of
 * view, or its pixels 1:1. A stand-in player for scale.
 */
function Preview({
  built,
  stages,
  proximity,
  goTo,
}: {
  built: Built
  stages: Stage[]
  proximity: boolean
  goTo: { level: number; n: number } | null
}) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const [distance, setDistance] = React.useState(160)
  const [screen, setScreen] = React.useState(1080)
  const [zoom, setZoom] = React.useState<"screen" | "pixels">("screen")
  const [walking, setWalking] = React.useState(false)
  const level = React.useRef(0)
  const [shown, setShown] = React.useState({ level: 0, frame: 0 })
  const image = useLevels(built)
  const blend = React.useMemo(() => document.createElement("canvas"), [])
  const state = React.useRef({ distance, screen, zoom, walking })
  state.current = { distance, screen, zoom, walking }

  // Asked to stand where a level shows alone: go there, and bring the view on screen.
  React.useEffect(() => {
    if (!goTo) return
    setWalking(false)
    setDistance(Math.min(FAR, Math.max(NEAR, distanceOf(goTo.level, built.sizes[0][1], screen))))
    canvas.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goTo])

  React.useEffect(() => {
    const start = performance.now()
    let walkFrom = 0
    let frame = requestAnimationFrame(function tick(now) {
      const t = (now - start) / 1000
      const s = state.current
      let d = s.distance
      if (s.walking) {
        if (!walkFrom) walkFrom = t - Math.acos(1 - 2 * (toSlider(d) / 1000)) * (12 / (2 * Math.PI))
        // Back and forth between the wall and across the room, every 12 seconds.
        d = fromSlider(1000 * (0.5 - 0.5 * Math.cos(((t - walkFrom) * 2 * Math.PI) / 12)))
        setDistance(d)
      } else walkFrom = 0
      const el = canvas.current
      if (el) {
        const f = Math.floor(t * FPS) % built.frames
        draw(el, d, s.screen, s.zoom, f)
        setShown((old) => (old.level === level.current && old.frame === f ? old : { level: level.current, frame: f }))
      }
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built, image])

  function draw(el: HTMLCanvasElement, d: number, screenHeight: number, mode: "screen" | "pixels", frame: number) {
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(el.clientWidth * dpr)
    const h = Math.round(el.clientHeight * dpr)
    if (el.width !== w || el.height !== h) {
      el.width = w
      el.height = h
    }
    const ctx = el.getContext("2d")!
    // Canvas pixels per screen pixel, and per unit on the wall.
    const k = mode === "screen" ? h / screenHeight : 1
    const unit = (k * screenPixels(d, screenHeight)) / SPRAY_UNITS
    const cx = w / 2, cy = h / 2

    // The wall: plaster blocks 64 × 32 units, a skirting, the floor.
    ctx.fillStyle = "#6e6458"
    ctx.fillRect(0, 0, w, h)
    const floor = cy + EYE * unit
    const bw = 64 * unit, bh = 32 * unit
    if (bh > 3) {
      ctx.strokeStyle = `rgba(40, 32, 26, ${Math.min(0.35, (bh - 3) / 20)})`
      ctx.lineWidth = Math.max(1, unit * 0.8)
      ctx.beginPath()
      for (let row = 0, y = floor; y > 0; row++, y -= bh) {
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        const offset = row % 2 ? bw / 2 : 0
        for (let x = ((cx + offset) % bw) - bw; x < w; x += bw) {
          ctx.moveTo(x, y)
          ctx.lineTo(x, y - bh)
        }
      }
      ctx.stroke()
    }
    const skirt = ctx.createLinearGradient(0, floor - 6 * unit, 0, floor)
    skirt.addColorStop(0, "#4b4037")
    skirt.addColorStop(1, "#3a3129")
    ctx.fillStyle = skirt
    ctx.fillRect(0, floor - 6 * unit, w, 6 * unit)
    const ground = ctx.createLinearGradient(0, floor, 0, h)
    ground.addColorStop(0, "#3d372f")
    ground.addColorStop(1, "#2a2621")
    ctx.fillStyle = ground
    ctx.fillRect(0, floor, w, Math.max(0, h - floor))

    // A player standing against the wall beside it.
    const px = cx + (SPRAY_UNITS / 2 + 40) * unit
    ctx.fillStyle = "rgba(24, 22, 26, 0.6)"
    ctx.beginPath()
    ctx.roundRect(px - 12 * unit, floor - (PLAYER - 14) * unit, 24 * unit, (PLAYER - 14) * unit, 6 * unit)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(px, floor - (PLAYER - 6) * unit, 7 * unit, 0, Math.PI * 2)
    ctx.fill()

    // The spray: the level its size on screen calls for, blended with the next.
    const [tw, th] = built.sizes[0]
    const sw = SPRAY_UNITS * unit, sh = (SPRAY_UNITS * th * unit) / tw
    const last = built.levels.length - 1
    const lambda = Math.min(last, levelAt(d, th, screenHeight))
    const l0 = Math.floor(lambda), mix = lambda - l0, l1 = Math.min(last, l0 + 1)
    level.current = mix < 0.5 ? l0 : l1
    const bwid = Math.max(1, Math.ceil(sw)), bhei = Math.max(1, Math.ceil(sh))
    if (blend.width !== bwid || blend.height !== bhei) {
      blend.width = bwid
      blend.height = bhei
    }
    const b = blend.getContext("2d")!
    b.clearRect(0, 0, bwid, bhei)
    // Magnified the game filters bilinearly; shrunk, the canvas's best is closest to a card's.
    const quality = (lvl: number) => (built.sizes[lvl][0] < bwid ? "low" : "high")
    b.imageSmoothingQuality = quality(l0)
    b.globalAlpha = 1 - mix
    b.drawImage(image(l0, frame), 0, 0, bwid, bhei)
    if (mix > 0.001 && l1 !== l0) {
      // Added, not layered: premultiplied colours summed are trilinear filtering's mix.
      b.globalCompositeOperation = "lighter"
      b.globalAlpha = mix
      b.imageSmoothingQuality = quality(l1)
      b.drawImage(image(l1, frame), 0, 0, bwid, bhei)
      b.globalCompositeOperation = "source-over"
    }
    b.globalAlpha = 1
    ctx.drawImage(blend, cx - sw / 2, cy - sh / 2, sw, sh)
  }

  const [, th] = built.sizes[0]
  const pixels = screenPixels(distance, screen)
  const lambda = Math.min(built.levels.length - 1, levelAt(distance, th, screen))
  const stageName = (i: number) => (stages[i]?.source.kind === "empty" ? "nothing" : (stages[i]?.name ?? ""))
  const strip = built.sizes.map((_, i) => i).filter((i) => built.sizes[i][1] >= 4 || i === 0)
  const marks = stages.length > 1 ? built.stageOf.map((s, i) => ({ s, i })).filter(({ s, i }) => i > 0 && built.stageOf[i - 1] !== s) : []
  const segment = (active: boolean) =>
    cn(
      "h-7 rounded-[5px] px-2.5 text-xs font-medium transition-colors",
      active ? "bg-[#3a3a42] text-foreground" : "text-muted-foreground hover:bg-white/7 hover:text-foreground"
    )

  const overlay = (active: boolean) =>
    cn("rounded px-1.5 py-0.5 text-[11px] transition-colors", active ? "bg-white/20 text-white" : "text-white/70 hover:text-white")

  return (
    <div className="flex flex-col gap-3">
      <div className="relative w-full overflow-hidden rounded-md bg-[#6e6458]" style={{ aspectRatio: "16 / 9" }}>
        <canvas ref={canvas} className="absolute inset-0 block size-full" aria-label="Spray preview" />
        <div className="absolute top-2 right-2 flex gap-0.5 rounded-md bg-black/55 p-0.5" role="group" aria-label="View">
          <button type="button" aria-pressed={zoom === "screen"} className={overlay(zoom === "screen")} onClick={() => setZoom("screen")}>
            Whole screen
          </button>
          <button type="button" aria-pressed={zoom === "pixels"} className={overlay(zoom === "pixels")} onClick={() => setZoom("pixels")}>
            Pixels 1:1
          </button>
        </div>
        <span className="absolute top-2 left-2 rounded bg-black/55 px-1.5 py-0.5 text-[11px] text-white/85 tabular-nums">
          {Math.round(distance)} units · {fmtMetres(distance)} · {Math.round(pixels)} px on a {screen}p screen
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-3">
          <span className="w-20 shrink-0 text-[13px]">Distance</span>
          <div className="relative flex-1">
            <input
              type="range"
              min={0}
              max={1000}
              step={1}
              value={toSlider(distance)}
              onChange={(e) => {
                setWalking(false)
                setDistance(fromSlider(Number(e.target.value)))
              }}
              className="w-full accent-(--mod)"
              aria-label="Distance from the wall"
            />
            {marks.map(({ i }) => {
              const d = distanceOf(i - 0.5, th, screen)
              if (d < NEAR || d > FAR) return null
              return (
                <span
                  key={i}
                  className="pointer-events-none absolute top-full -mt-0.5 h-2 w-px bg-(--mod)"
                  style={{ left: `${toSlider(d) / 10}%` }}
                  title={`${stageName(built.stageOf[i])} from here`}
                />
              )
            })}
          </div>
          <Button variant="secondary" className="h-7 w-20 bg-[#29292f] px-2 text-xs" onClick={() => setWalking((v) => !v)}>
            {walking ? "Stop" : "Walk"}
          </Button>
        </div>
      </div>

      {proximity && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="w-20 shrink-0 text-[13px]">Screen</span>
          <div className="flex items-center gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]" role="group" aria-label="Screen">
            {SCREENS.map((s) => (
              <button key={s} type="button" aria-pressed={screen === s} className={segment(screen === s)} onClick={() => setScreen(s)}>
                {s === 2160 ? "4K" : `${s}p`}
              </button>
            ))}
          </div>
        </div>
      )}

      {proximity && (
        <>
      <div className="-m-0.5 flex gap-2 overflow-x-auto p-0.5 pb-1.5">
        {strip.map((i) => {
          const weight = Math.max(0, 1 - Math.abs(lambda - i))
          return (
            <button
              key={i}
              type="button"
              title={`Shows alone at ${Math.round(distanceOf(i, th, screen))} units on a ${screen}p screen`}
              onClick={() => {
                setWalking(false)
                setDistance(Math.min(FAR, Math.max(NEAR, distanceOf(i, th, screen))))
              }}
              className={cn(
                "flex w-16 shrink-0 flex-col items-center gap-1 rounded-md p-1.5 ring-1 transition-colors",
                weight > 0 ? "bg-[#1d1d22]" : "bg-[#151518]",
                shown.level === i ? "ring-(--mod)" : "ring-[#323239] hover:ring-[#4a4a52]"
              )}
            >
              <LevelThumb canvas={image(i, shown.frame % built.frames)} />
              <span className="text-[10px] text-muted-foreground tabular-nums">
                {built.sizes[i][0]}
                {weight > 0 && weight < 1 && <span className="text-foreground"> {Math.round(weight * 100)}%</span>}
              </span>
              {stages.length > 1 && <span className="w-full truncate text-center text-[10px] text-muted-foreground">{stageName(built.stageOf[i])}</span>}
            </button>
          )
        })}
      </div>
      <p className="text-xs/relaxed text-muted-foreground">
        The spray's mipmap levels: the game draws the one closest to the spray's size on screen, blending into the next. Click one
        to stand where it shows alone.
        {built.hidden.length > 0 && <span className="text-[#f87171]"> Some pictures start past the last level and won't show.</span>}
      </p>
        </>
      )}
    </div>
  )
}

function LevelThumb({ canvas }: { canvas: HTMLCanvasElement }) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const ctx = el.getContext("2d")!
    ctx.clearRect(0, 0, el.width, el.height)
    // Small levels stay blocky, so their pixels show.
    ctx.imageSmoothingEnabled = canvas.width >= el.width
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(canvas, 0, 0, el.width, el.height)
  }, [canvas])
  return (
    <canvas
      ref={ref}
      width={96}
      height={96}
      className="size-12 rounded-sm bg-[conic-gradient(#2a2a30_25%,#1e1e23_0_50%,#2a2a30_0_75%,#1e1e23_0)] bg-size-[12px_12px]"
    />
  )
}
