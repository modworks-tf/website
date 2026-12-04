import * as React from "react"
import { Snippet } from "@/components/app/Snippet"
import { Button } from "@/components/ui/button"
import { DownloadSimpleIcon } from "@/components/ui/icons"
import { HITSOUND_CONVERTER } from "@/data/tools"
import { cn } from "@/lib/utils"
import { makeZip, type ZipEntry } from "@/lib/zip"
import {
  audible,
  DEFAULT_LENGTH,
  decode,
  encodeWav,
  gainToDb,
  MAX_LENGTH,
  peak,
  RATE,
  render,
  span,
  UnreadableAudio,
  type Edit,
} from "./hitsound/audio"
import { isVsnd, vsndToPlayable, VsndError } from "./hitsound/vsnd"

/**
 * The Hitsound Converter: takes almost any sound file, lets the player cut it,
 * level it and hear it, and writes it as the WAV TF2 plays for hits, kills or
 * both, alone or in a zip laid out for tf/custom. Everything happens in the
 * browser. Hydrated (client:load).
 */

type Kind = "hit" | "kill" | "both"
type Format = "zip" | "wav"

const STORE = "modworks:hitsound"
/** Sorts before other sound packs in tf/custom, so TF2 reads these files first. */
export const FOLDER = "!hitsounds"
/** Bigger files than this are long recordings or videos; decoding them takes too much memory. */
const MAX_FILE = 150 * 1024 * 1024
const MIN_LENGTH = 0.01
const GAIN_RANGE = { min: -40, max: 30 }
const ACCEPT =
  "audio/*,video/*,.wav,.mp3,.ogg,.oga,.opus,.flac,.m4a,.aac,.mp4,.webm,.weba,.mka,.mkv,.mov,.aif,.aiff,.caf,.3gp,.amr,.wma,.vsnd_c"

const FILES: Record<Exclude<Kind, "both">, string> = { hit: "hitsound.wav", kill: "killsound.wav" }
const KIND_LABEL: Record<Kind, string> = { hit: "Hit sound", kill: "Kill sound", both: "Both" }

/** Console commands that turn the sounds on and pick the custom file (effect 0 reads sound/ui/<name>.wav). */
function command(kind: Kind) {
  const hit = "tf_dingalingaling 1; tf_dingalingaling_effect 0"
  const kill = "tf_dingalingaling_lasthit 1; tf_dingalingaling_last_effect 0"
  return [kind !== "kill" && hit, kind !== "hit" && kill, "snd_restart"].filter(Boolean).join("; ")
}

function readme(kind: Kind, seconds: number) {
  const names = kindFiles(kind)
  return [
    `Your ${kind === "both" ? "hit and kill sound" : KIND_LABEL[kind].toLowerCase()}, made by modworks.tf's Hitsound Converter.`,
    `${names.join(" and ")}: 16-bit PCM WAV, mono, ${RATE.toLocaleString("en-US")} Hz, ${seconds.toFixed(3)} s.`,
    ``,
    `1. Drag the "custom" folder in this zip onto your tf folder, and replace the files when asked.`,
    `   It adds custom/${FOLDER}/sound/ui/${names.join(` and custom/${FOLDER}/sound/ui/`)}.`,
    `   The folder's name sorts first, so TF2 reads these before any other sound pack.`,
    `2. Restart TF2 if the ${FOLDER} folder is new: it only finds new folders in tf/custom when it starts.`,
    `3. In game, paste this in the console (it's saved, so once is enough):`,
    `   ${command(kind)}`,
    ``,
    `To change the sound later, replace the file and type snd_restart; no restart needed.`,
    `To go back to the game's own sound, delete ${names.join(" and ")} from the folder and type snd_restart.`,
  ].join("\r\n")
}

const kindFiles = (kind: Kind) => (kind === "both" ? [FILES.hit, FILES.kill] : [FILES[kind]])

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = name
  // In the page while it's clicked: some browsers ignore a click on a link that isn't.
  a.style.display = "none"
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const fmtDb = (db: number) => (db === -Infinity ? "−∞" : `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)}`)
const fmtSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(2)} MB`)

interface Loaded {
  name: string
  source: Float32Array
  duration: number
}

type Status = { kind: "idle" } | { kind: "loading"; text: string } | { kind: "error"; text: string }

interface Settings {
  kind: Kind
  format: Format
  fadeIn: number
  fadeOut: number
}

const SETTINGS: Settings = { kind: "hit", format: "zip", fadeIn: 0, fadeOut: 10 }

export function HitsoundConverter() {
  const [status, setStatus] = React.useState<Status>({ kind: "idle" })
  const [file, setFile] = React.useState<Loaded | null>(null)
  const [settings, setSettings] = React.useState<Settings>(SETTINGS)
  const [range, setRange] = React.useState({ start: 0, end: DEFAULT_LENGTH })
  const [gainDb, setGainDb] = React.useState(0)
  const [view, setView] = React.useState({ from: 0, to: 1 })
  const [playAt, setPlayAt] = React.useState<number | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const fileInput = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "null")
      if (saved) setSettings({ ...SETTINGS, ...saved })
    } catch {}
  }, [])
  React.useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(settings))
    } catch {}
  }, [settings])

  const edit: Edit = { ...range, gainDb, fadeIn: settings.fadeIn, fadeOut: settings.fadeOut }
  const result = React.useMemo(
    () => (file ? render(file.source, edit) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [file, range.start, range.end, gainDb, settings.fadeIn, settings.fadeOut]
  )
  const sourcePeak = React.useMemo(() => {
    if (!file) return 0
    const { from, to } = span(file.source, range)
    return peak(file.source, from, to)
  }, [file, range])

  async function open(input: File) {
    stop()
    if (input.size > MAX_FILE) {
      setStatus({ kind: "error", text: `That file is ${fmtSize(input.size)}. Cut it shorter first, or pick one under ${fmtSize(MAX_FILE)}.` })
      return
    }
    setStatus({ kind: "loading", text: `Reading ${input.name}…` })
    try {
      let data = await input.arrayBuffer()
      // Source 2's compiled sounds: take the audio out of the resource first.
      const head = new Uint8Array(data)
      if (/\.vsnd_c$/i.test(input.name) || isVsnd(head)) data = vsndToPlayable(head)
      const source = await decode(data)
      const duration = source.length / RATE
      const sound = audible(source) ?? { start: 0, end: duration }
      setFile({ name: input.name, source, duration })
      setRange({ start: sound.start, end: Math.min(sound.end, sound.start + DEFAULT_LENGTH) })
      setGainDb(0)
      setView({ from: 0, to: duration })
      setStatus({ kind: "idle" })
    } catch (error) {
      const text =
        error instanceof UnreadableAudio
          ? `${error.message} Try a WAV, MP3, OGG, FLAC, M4A or .vsnd_c file.`
          : error instanceof VsndError
            ? error.message
            : `Couldn't read that file: ${(error as Error).message}`
      setStatus({ kind: "error", text })
    }
  }

  // In development, a way in for automated checks, which can't use a file picker.
  React.useEffect(() => {
    if (import.meta.env.DEV) (window as any).__hitsoundOpen = open
  })

  // Playback: exactly the samples that will be written.
  const audio = React.useRef<{ ctx: AudioContext; node: AudioBufferSourceNode | null; frame: number } | null>(null)
  function stop() {
    const a = audio.current
    if (!a) return
    cancelAnimationFrame(a.frame)
    if (a.node) {
      a.node.onended = null
      try {
        a.node.stop()
      } catch {}
      a.node = null
    }
    setPlayAt(null)
  }
  function play() {
    if (!result || !result.samples.length) return
    stop()
    if (!audio.current) {
      const Ctx = (window as any).AudioContext ?? (window as any).webkitAudioContext
      audio.current = { ctx: new Ctx(), node: null, frame: 0 }
    }
    const a = audio.current!
    a.ctx.resume()
    const buffer = a.ctx.createBuffer(1, result.samples.length, RATE)
    buffer.getChannelData(0).set(result.samples)
    const node = a.ctx.createBufferSource()
    node.buffer = buffer
    node.connect(a.ctx.destination)
    const began = a.ctx.currentTime
    node.start()
    node.onended = stop
    a.node = node
    const start = range.start
    setPlayAt(start)
    a.frame = requestAnimationFrame(function tick() {
      setPlayAt(start + Math.min(a.ctx.currentTime - began, buffer.duration))
      a.frame = requestAnimationFrame(tick)
    })
  }
  const playing = playAt !== null
  // Any change to what's heard stops what's playing.
  React.useEffect(stop, [result])
  React.useEffect(() => () => {
    stop()
    audio.current?.ctx.close()
  }, [])

  function setSpan(start: number, end: number) {
    if (!file) return
    start = clamp(start, 0, file.duration - MIN_LENGTH)
    end = clamp(end, start + MIN_LENGTH, Math.min(file.duration, start + MAX_LENGTH))
    setRange({ start, end })
  }

  function trimSilence() {
    if (!file) return
    const { from, to } = span(file.source, range)
    const sound = audible(file.source.subarray(from, to))
    if (sound) setSpan(range.start + sound.start, range.start + sound.end)
  }

  function normalize() {
    // To 1 dB under full scale: as loud as it goes without clipping.
    if (sourcePeak > 0) setGainDb(clamp(Math.round((-1 - gainToDb(sourcePeak)) * 10) / 10, GAIN_RANGE.min, GAIN_RANGE.max))
  }

  function zoomToCut() {
    if (!file) return
    const pad = Math.max((range.end - range.start) * 0.15, 0.005)
    setView({ from: Math.max(0, range.start - pad), to: Math.min(file.duration, range.end + pad) })
  }

  const wav = React.useMemo(() => (result ? encodeWav(result.samples) : null), [result])

  function download(only?: Exclude<Kind, "both">) {
    if (!wav) return
    const bytes = wav as BlobPart
    if (settings.format === "wav") {
      const name = only ? FILES[only] : FILES[settings.kind as Exclude<Kind, "both">]
      save(new Blob([bytes], { type: "audio/wav" }), name)
      return
    }
    const entries: ZipEntry[] = kindFiles(settings.kind).map((name) => ({ name: `custom/${FOLDER}/sound/ui/${name}`, data: wav }))
    entries.push({ name: "README.txt", data: readme(settings.kind, wav.length > 44 ? (wav.length - 44) / 2 / RATE : 0) })
    const zipName = { hit: "hitsound", kill: "killsound", both: "hitsound_killsound" }[settings.kind]
    save(makeZip(entries), `${zipName}.zip`)
  }

  function onDrop(event: React.DragEvent) {
    event.preventDefault()
    setDragging(false)
    const dropped = event.dataTransfer.files?.[0]
    if (dropped) open(dropped)
  }
  const dropProps = {
    onDragOver: (event: React.DragEvent) => {
      event.preventDefault()
      setDragging(true)
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false)
    },
    onDrop,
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

  if (!file) {
    return (
      <div
        {...dropProps}
        className={cn(
          "flex flex-col items-start gap-4 rounded-lg bg-card p-6 ring-1 ring-border transition-shadow",
          dragging && "ring-2 ring-(--mod)"
        )}
      >
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="text-base font-semibold">Choose a sound</h2>
          <p className="text-sm/relaxed text-muted-foreground">
            WAV, MP3, OGG, FLAC, M4A, Opus, the sound from a video, or a Source 2 sound (.vsnd_c) from CS2, Deadlock or
            Dota 2: anything your browser can play, and then some. It's turned into the
            one kind of file TF2 plays every time, a 16-bit mono WAV at 44,100 Hz. Everything happens in this browser:
            nothing is uploaded.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button className={cn("h-9 px-4", accent)} onClick={() => fileInput.current?.click()} disabled={status.kind === "loading"}>
            Choose a sound file
          </Button>
          <span className="text-sm text-muted-foreground">or drop one here</span>
        </div>
        {picker}
        {status.kind === "loading" && <p className="text-sm text-muted-foreground">{status.text}</p>}
        {status.kind === "error" && <p className="text-sm text-[#f87171]">{status.text}</p>}
      </div>
    )
  }

  const length = range.end - range.start
  const outPeak = gainToDb(Math.min(1, sourcePeak * 10 ** (gainDb / 20)))
  const clipped = result?.clipped ?? 0
  const size = wav?.length ?? 0
  const files = kindFiles(settings.kind)
  const twoWavs = settings.format === "wav" && settings.kind === "both"
  const zoomed = view.from > 0 || view.to < file.duration

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <section
          {...dropProps}
          className={cn("flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border", dragging && "ring-2 ring-(--mod)")}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 truncate text-sm font-medium" title={file.name}>
              {file.name}
              <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">{file.duration.toFixed(2)} s</span>
            </p>
            <button
              type="button"
              className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              onClick={() => fileInput.current?.click()}
            >
              Choose another file
            </button>
          </div>
          {picker}
          <Waveform
            file={file}
            samples={result?.samples ?? null}
            range={range}
            gainDb={gainDb}
            view={view}
            playAt={playAt}
            onSpan={setSpan}
            onToggle={() => (playing ? stop() : play())}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button className={cn("h-8 min-w-24 px-3", accent)} onClick={() => (playing ? stop() : play())}>
              {playing ? "Stop" : "Play"}
            </Button>
            <Button variant="secondary" className="bg-[#29292f]" onClick={zoomToCut}>
              Zoom to the cut
            </Button>
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => setView({ from: 0, to: file.duration })} disabled={!zoomed}>
              Whole file
            </Button>
            <span className="ml-auto text-xs text-muted-foreground">Drag the edges to cut, the middle to move it. Space plays.</span>
          </div>
          {status.kind === "loading" && <p className="text-sm text-muted-foreground">{status.text}</p>}
          {status.kind === "error" && <p className="text-sm text-[#f87171]">{status.text}</p>}
        </section>

        <div className="grid grid-cols-1 gap-4 @2xl/main:grid-cols-2">
          <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
            <p className={label}>Length</p>
            <div className="grid grid-cols-3 gap-2">
              <SecondsField name="Start" value={range.start} onCommit={(v) => setSpan(v, Math.max(range.end, v + MIN_LENGTH))} />
              <SecondsField name="End" value={range.end} onCommit={(v) => setSpan(Math.min(range.start, v - MIN_LENGTH), v)} />
              <SecondsField name="Length" value={length} onCommit={(v) => setSpan(range.start, range.start + v)} />
            </div>
            <Fader
              name="Fade in"
              unit="ms"
              min={0}
              max={200}
              step={1}
              value={settings.fadeIn}
              onChange={(fadeIn) => setSettings({ ...settings, fadeIn })}
              reset={SETTINGS.fadeIn}
            />
            <Fader
              name="Fade out"
              unit="ms"
              min={0}
              max={1000}
              step={5}
              value={settings.fadeOut}
              onChange={(fadeOut) => setSettings({ ...settings, fadeOut })}
              reset={SETTINGS.fadeOut}
            />
            <Button variant="secondary" className="bg-[#29292f]" onClick={trimSilence}>
              Trim silence from the ends
            </Button>
            {length > 1.5 && (
              <p className="text-xs/relaxed text-[#fbbf24]">
                {length.toFixed(2)} s is long for a {settings.kind === "kill" ? "kill" : "hit"} sound: it plays on every{" "}
                {settings.kind === "kill" ? "kill" : "hit"}, and long ones stack up under fast fire. Most are under half a second.
              </p>
            )}
            <p className="text-xs/relaxed text-muted-foreground">Cuts are held to {MAX_LENGTH} seconds.</p>
          </section>

          <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
            <p className={label}>Volume</p>
            <Fader
              name="Gain"
              unit="dB"
              min={GAIN_RANGE.min}
              max={GAIN_RANGE.max}
              step={0.5}
              value={gainDb}
              onChange={setGainDb}
              reset={0}
              format={fmtDb}
            />
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Loudest point</span>
              <span className={cn("tabular-nums", clipped ? "text-[#f87171]" : "text-foreground")}>
                {clipped ? `clipping (${fmtDb(gainToDb(sourcePeak) + gainDb)} dB)` : `${fmtDb(outPeak)} dB`}
              </span>
            </div>
            <Meter db={gainToDb(sourcePeak) + gainDb} />
            <Button variant="secondary" className="bg-[#29292f]" onClick={normalize} disabled={!sourcePeak}>
              Make it as loud as it goes
            </Button>
            {clipped > 0 ? (
              <p className="text-xs/relaxed text-[#f87171]">
                {clipped.toLocaleString("en-US")} samples are past full scale and get flattened, which crackles. Lower the gain
                by {(gainToDb(sourcePeak) + gainDb).toFixed(1)} dB, or press the button above.
              </p>
            ) : (
              <p className="text-xs/relaxed text-muted-foreground">
                This sets the file's own loudness. TF2 plays it at <code>tf_dingaling_volume</code> on top, 0.75 by default.
                Double-click a slider to reset it.
              </p>
            )}
          </section>
        </div>
      </div>

      <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
        <p className={label}>Use it as</p>
        <div className={segments} role="group" aria-label="Use it as">
          {(["hit", "kill", "both"] as Kind[]).map((k) => (
            <button key={k} type="button" aria-pressed={settings.kind === k} className={segment(settings.kind === k)} onClick={() => setSettings({ ...settings, kind: k })}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <p className={label}>Download as</p>
        <div className={segments} role="group" aria-label="Download as">
          {(["zip", "wav"] as Format[]).map((f) => (
            <button key={f} type="button" aria-pressed={settings.format === f} className={segment(settings.format === f)} onClick={() => setSettings({ ...settings, format: f })}>
              .{f}
            </button>
          ))}
        </div>

        <code className="flex flex-col gap-1 rounded-md bg-[#151518] p-2 text-[11px] break-all ring-1 ring-[#323239]">
          {settings.format === "zip" ? (
            <>
              {files.map((name) => (
                <span key={name}>custom/{FOLDER}/sound/ui/{name}</span>
              ))}
              <span>README.txt</span>
            </>
          ) : (
            files.map((name) => <span key={name}>{name}</span>)
          )}
        </code>
        <p className="text-xs text-muted-foreground tabular-nums">
          16-bit WAV · mono · 44,100 Hz · {length.toFixed(3)} s · {fmtSize(size)}
          {files.length > 1 && " each"}
        </p>

        {twoWavs ? (
          <div className="flex gap-2">
            {(["hit", "kill"] as const).map((k) => (
              <Button key={k} className={cn("h-9 flex-1", accent)} onClick={() => download(k)} disabled={!wav}>
                <DownloadSimpleIcon />
                {FILES[k]}
              </Button>
            ))}
          </div>
        ) : (
          <Button className={cn("h-9", accent)} onClick={() => download()} disabled={!wav}>
            <DownloadSimpleIcon />
            Download the {settings.format === "zip" ? "zip" : FILES[settings.kind as Exclude<Kind, "both">]}
          </Button>
        )}

        <ol className="flex list-decimal flex-col gap-1 pl-4 text-xs/relaxed text-muted-foreground">
          {settings.format === "zip" ? (
            <li>Open the zip and drag its custom folder onto your tf folder, replacing the files when asked.</li>
          ) : (
            <li>
              Put {files.length > 1 ? "them" : "it"} in <code>tf/custom/{FOLDER}/sound/ui/</code>, making the folders if
              they're not there. Keep the name{files.length > 1 && "s"}: TF2 looks for {files.join(" and ")}.
            </li>
          )}
          <li>Restart TF2 if the folder is new: it only finds new folders in tf/custom when it starts.</li>
          <li>Paste this in the console. It's saved, so once is enough; later swaps only need snd_restart.</li>
        </ol>
        <Snippet code={command(settings.kind)} />
      </section>
    </div>
  )
}

/** Seconds, typed: kept as typed until Enter or leaving the field, then clamped by the caller. */
function SecondsField({ name, value, onCommit }: { name: string; value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = React.useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const v = Number(draft.replace(",", "."))
    if (Number.isFinite(v)) onCommit(v)
    setDraft(null)
  }
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[13px]">{name}</span>
      <span className="relative">
        <input
          inputMode="decimal"
          value={draft ?? value.toFixed(3)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit()
            if (event.key === "Escape") setDraft(null)
          }}
          className="h-8 w-full min-w-0 rounded-md bg-[#151518] pr-5 pl-2 text-right text-[13px] tabular-nums ring-1 ring-[#323239] outline-none focus:ring-[#46464e]"
          aria-label={`${name} in seconds`}
        />
        <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">s</span>
      </span>
    </label>
  )
}

function Fader(props: {
  name: string
  unit: string
  min: number
  max: number
  step: number
  value: number
  reset: number
  onChange: (v: number) => void
  format?: (v: number) => string
}) {
  const { name, unit, min, max, step, value, reset, onChange, format = (v) => String(v) } = props
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px]">{name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {format(value)} {unit}
        </span>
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
        aria-label={`${name} in ${unit}`}
      />
    </div>
  )
}

/** The cut's loudest point on a −48 to 0 dB scale, red where it would clip. */
function Meter({ db }: { db: number }) {
  const floor = -48
  const fill = clamp((db - floor) / -floor, 0, 1)
  return (
    <div className="relative h-2 overflow-hidden rounded-full bg-[#151518] ring-1 ring-[#323239]">
      <div
        className={cn("absolute inset-y-0 left-0 rounded-full transition-[width]", db > 0 ? "bg-[#f87171]" : db > -6 ? "bg-[#fbbf24]" : "bg-(--mod)")}
        style={{ width: `${fill * 100}%` }}
      />
    </div>
  )
}

type Drag = { mode: "start" | "end" | "move" | "new"; anchor: number; moved: boolean; x: number }

/**
 * The whole file's waveform, the cut drawn as it will sound (gain, fades and
 * clipping included) and the rest greyed out, with handles to drag.
 */
function Waveform(props: {
  file: Loaded
  samples: Float32Array | null
  range: { start: number; end: number }
  gainDb: number
  view: { from: number; to: number }
  playAt: number | null
  onSpan: (start: number, end: number) => void
  onToggle: () => void
}) {
  const { file, samples, range, gainDb, view, playAt, onSpan, onToggle } = props
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const drag = React.useRef<Drag | null>(null)
  const [cursor, setCursor] = React.useState("crosshair")

  const draw = React.useCallback(() => {
    const el = canvas.current
    if (!el) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.max(1, Math.round(el.clientWidth * dpr))
    const h = Math.max(1, Math.round(el.clientHeight * dpr))
    if (el.width !== w || el.height !== h) {
      el.width = w
      el.height = h
    }
    const g = el.getContext("2d")!
    g.clearRect(0, 0, w, h)
    const len = view.to - view.from
    const xOf = (t: number) => ((t - view.from) / len) * w
    const mid = h / 2
    const amp = h / 2 - 2 * dpr
    const gain = 10 ** (gainDb / 20)
    const { source } = file
    const from = Math.round(range.start * RATE)
    const to = from + (samples?.length ?? 0)

    // The cut's ground.
    const sx = xOf(range.start)
    const ex = xOf(range.end)
    g.fillStyle = `${HITSOUND_CONVERTER.color}1f`
    g.fillRect(sx, 0, ex - sx, h)

    // Ticks along the top, at a round step that gives about eight.
    const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
    const step = steps.find((s) => len / s <= 8) ?? 600
    g.font = `${10 * dpr}px ui-sans-serif, system-ui, sans-serif`
    g.textBaseline = "top"
    for (let t = Math.ceil(view.from / step) * step; t <= view.to; t += step) {
      const x = Math.round(xOf(t)) + 0.5
      g.fillStyle = "#2a2a30"
      g.fillRect(x, 0, 1, h)
      g.fillStyle = "#5a5a62"
      const digits = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0
      g.fillText(`${t.toFixed(digits)}s`, x + 3 * dpr, 3 * dpr)
    }
    // Full scale, where it starts to clip.
    g.fillStyle = "#2a2a30"
    g.fillRect(0, mid - amp, w, 1)
    g.fillRect(0, mid + amp, w, 1)
    g.fillRect(0, mid, w, 1)

    // The wave: per column, its lowest and highest point.
    const perCol = (len * RATE) / w
    for (let x = 0; x < w; x++) {
      const a = Math.floor(view.from * RATE + x * perCol)
      const b = Math.max(a + 1, Math.floor(view.from * RATE + (x + 1) * perCol))
      if (a >= source.length) break
      let lo = 1
      let hi = -1
      let inCut = false
      for (let i = Math.max(0, a); i < Math.min(b, source.length); i++) {
        let v: number
        if (samples && i >= from && i < to) {
          v = samples[i - from]
          inCut = true
        } else v = Math.max(-1, Math.min(1, source[i] * gain))
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
      if (hi < lo) continue
      g.fillStyle = inCut ? (hi >= 1 || lo <= -1 ? "#f87171" : HITSOUND_CONVERTER.color) : "#4a4a52"
      const top = mid - hi * amp
      g.fillRect(x, top, 1, Math.max(1, mid - lo * amp - top))
    }

    // The handles.
    g.fillStyle = HITSOUND_CONVERTER.color
    for (const x of [sx, ex]) {
      g.fillRect(Math.round(x) - dpr, 0, 2 * dpr, h)
      g.fillRect(Math.round(x) - 4 * dpr, h - 10 * dpr, 8 * dpr, 10 * dpr)
    }
    if (playAt !== null) {
      g.fillStyle = "#ffffff"
      g.fillRect(Math.round(xOf(playAt)), 0, dpr, h)
    }
  }, [file, samples, range, gainDb, view, playAt])

  React.useEffect(draw, [draw])
  React.useEffect(() => {
    const el = canvas.current
    if (!el) return
    const observer = new ResizeObserver(() => draw())
    observer.observe(el)
    return () => observer.disconnect()
  }, [draw])

  const timeAt = (clientX: number) => {
    const rect = canvas.current!.getBoundingClientRect()
    return view.from + clamp((clientX - rect.left) / rect.width, 0, 1) * (view.to - view.from)
  }
  const hit = (clientX: number): Drag["mode"] => {
    const rect = canvas.current!.getBoundingClientRect()
    const px = (t: number) => rect.left + ((t - view.from) / (view.to - view.from)) * rect.width
    if (Math.abs(clientX - px(range.end)) <= 8) return "end"
    if (Math.abs(clientX - px(range.start)) <= 8) return "start"
    const t = timeAt(clientX)
    return t > range.start && t < range.end ? "move" : "new"
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const mode = hit(event.clientX)
    const t = timeAt(event.clientX)
    drag.current = { mode, anchor: mode === "move" ? t - range.start : t, moved: false, x: event.clientX }
  }
  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const d = drag.current
    if (!d) {
      const mode = hit(event.clientX)
      setCursor(mode === "start" || mode === "end" ? "ew-resize" : mode === "move" ? "grab" : "crosshair")
      return
    }
    if (!d.moved && Math.abs(event.clientX - d.x) < 3) return
    d.moved = true
    const t = timeAt(event.clientX)
    const max = MAX_LENGTH
    if (d.mode === "start") onSpan(clamp(t, Math.max(0, range.end - max), range.end - MIN_LENGTH), range.end)
    else if (d.mode === "end") onSpan(range.start, clamp(t, range.start + MIN_LENGTH, range.start + max))
    else if (d.mode === "move") {
      const len = range.end - range.start
      const start = clamp(t - d.anchor, 0, file.duration - len)
      onSpan(start, start + len)
    } else {
      const a = d.anchor
      if (t >= a) onSpan(a, Math.min(Math.max(t, a + MIN_LENGTH), a + max))
      else onSpan(Math.max(t, a - max), a)
    }
  }
  function onPointerUp() {
    const d = drag.current
    drag.current = null
    // A click without a drag plays the cut.
    if (d && !d.moved) onToggle()
  }

  return (
    <canvas
      ref={canvas}
      tabIndex={0}
      aria-label={`Waveform. The cut runs from ${range.start.toFixed(3)} to ${range.end.toFixed(3)} seconds; Space plays it.`}
      className="h-40 w-full touch-none rounded-md bg-[#151518] ring-1 ring-[#323239] outline-none focus-visible:ring-(--mod)"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (drag.current = null)}
      onKeyDown={(event) => {
        if (event.key === " ") {
          event.preventDefault()
          onToggle()
        }
      }}
    />
  )
}
