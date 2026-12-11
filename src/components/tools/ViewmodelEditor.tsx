import * as React from "react"
import { Button } from "@/components/ui/button"
import { CheckIcon, CopyIcon, DownloadSimpleIcon } from "@/components/ui/icons"
import { cn } from "@/lib/utils"
import { lookupFromFiles, MissingFile, type FileLookup } from "@/lib/source/game"
import type { Mat34 } from "@/lib/source/math"
import type { SeqDesc } from "@/lib/source/mdl"
import { CLASSES, type TfClass, type TfWeapon } from "@/lib/source/tf-items"
import { armsBones, heldPart, mergedBones, sequencePose, skin, viewmodelFov, viewPlacement, type LoadedModel } from "@/lib/source/viewmodel"
import { ViewmodelRenderer, type PreviewRenderer } from "./viewmodel/renderer"
import { SoftwareRenderer } from "./viewmodel/software"
import { CLASS_NAMES, CustomFolder, rivalNote } from "./viewmodel/CustomFolder"
import { isZero, placementMatrix, Session, ZERO, type ClassData, type ClassSettings, type Placement, type Settings } from "./viewmodel/session"

/**
 * The Viewmodel Editor: reads the player's own TF2 files in the browser
 * (nothing is uploaded), shows a class's viewmodel as the game draws it,
 * lets them move and turn it for all weapons or one group of weapons, and
 * writes a .vpk with the moved animations for tf/custom. Hydrated
 * (client:load).
 */

const STORE = "modworks:viewmodels"
const ASPECTS = [
  { label: "4:3", value: 4 / 3 },
  { label: "16:10", value: 16 / 10 },
  { label: "16:9", value: 16 / 9 },
  { label: "21:9", value: 64 / 27 },
]
const SLIDERS: { key: keyof Placement; label: string; unit: string; range: number; step: number }[] = [
  { key: "x", label: "Forward / Back", unit: "", range: 30, step: 0.1 },
  { key: "y", label: "Right / Left", unit: "", range: 30, step: 0.1 },
  { key: "z", label: "Up / Down", unit: "", range: 30, step: 0.1 },
  { key: "pitch", label: "Pitch Up / Down", unit: "°", range: 45, step: 0.5 },
  { key: "yaw", label: "Yaw Right / Left", unit: "°", range: 45, step: 0.5 },
  { key: "roll", label: "Roll Right / Left", unit: "°", range: 45, step: 0.5 },
]

interface Preview {
  fov: number
  aspect: number
  flip: boolean
  minimal: boolean
  team: 0 | 1
  /** How wide the preview is drawn, as a percentage of the space it has. */
  size: number
}

const PREVIEW: Preview = { fov: 54, aspect: 16 / 9, flip: false, minimal: false, team: 0, size: 70 }

function loadSettings(): { settings: Settings; preview: Preview; custom: boolean } {
  const preview: Preview = { ...PREVIEW }
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "null")
    if (saved) return { settings: saved.settings ?? {}, preview: { ...preview, ...saved.preview }, custom: saved.custom !== false }
  } catch {}
  return { settings: {}, preview, custom: true }
}

type Status = { kind: "idle" } | { kind: "loading"; text: string } | { kind: "error"; text: string } | { kind: "ready" }

const fmt = (n: number) => (Math.round(n * 100) / 100).toString()

export function ViewmodelEditor() {
  const [status, setStatus] = React.useState<Status>({ kind: "idle" })
  const [session, setSession] = React.useState<Session | null>(null)
  const [cls, setCls] = React.useState<TfClass>("scout")
  const [classData, setClassData] = React.useState<ClassData | null>(null)
  /** The group being edited, or "all". */
  const [target, setTarget] = React.useState<string>("all")
  /** The group shown in the preview while "all" is being edited. */
  const [shown, setShown] = React.useState<string | null>(null)
  const [weaponModel, setWeaponModel] = React.useState<LoadedModel | null>(null)
  const [seqLabel, setSeqLabel] = React.useState<string | null>(null)
  const [playing, setPlaying] = React.useState(true)
  const [settings, setSettings] = React.useState<Settings>({})
  const [preview, setPreview] = React.useState<Preview>(PREVIEW)
  const [generating, setGenerating] = React.useState(false)
  const [generated, setGenerated] = React.useState<string | null>(null)
  const [copied, setCopied] = React.useState(false)
  /** Whether the mods in tf/custom are built on, as the game would load them, or left out. */
  const [useCustom, setUseCustom] = React.useState(true)

  const canvas = React.useRef<HTMLCanvasElement>(null)
  const renderer = React.useRef<PreviewRenderer | null>(null)
  const cycle = React.useRef(0)
  const folderInput = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    const saved = loadSettings()
    setSettings(saved.settings)
    setPreview(saved.preview)
    setUseCustom(saved.custom)
  }, [])

  React.useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ settings, preview, custom: useCustom }))
    } catch {}
  }, [settings, preview, useCustom])

  function chooseCustom(on: boolean) {
    session?.setCustom(on)
    setUseCustom(on)
    setGenerated(null)
  }

  async function openLookup(lookup: FileLookup | null) {
    if (!lookup) {
      setStatus({ kind: "error", text: "That folder doesn't have TF2's game files in it. Pick the tf folder inside Team Fortress 2." })
      return
    }
    setStatus({ kind: "loading", text: "Reading your game files…" })
    try {
      const next = await Session.open(lookup)
      next.setCustom(useCustom)
      setSession(next)
      setStatus({ kind: "ready" })
    } catch (error) {
      const text =
        error instanceof MissingFile
          ? `Couldn't find ${error.path}. Pick the tf folder inside Team Fortress 2.`
          : `Couldn't read the game files: ${(error as Error).message}`
      setStatus({ kind: "error", text })
    }
  }

  // In development, a way in for automated checks, which can't use a folder picker.
  React.useEffect(() => {
    if (import.meta.env.DEV) (window as any).__viewmodelEditorOpen = openLookup
  })

  // The class: its arms, animations and weapon groups.
  React.useEffect(() => {
    if (!session) return
    let live = true
    setStatus({ kind: "loading", text: `Loading the ${CLASS_NAMES[cls]}…` })
    session
      .loadClass(cls, preview.team)
      .then((data) => {
        if (!live) return
        setClassData(data)
        setStatus({ kind: "ready" })
      })
      .catch((error) => {
        if (!live) return
        const text = (error as Error).message
        // A broken mod in tf/custom shouldn't leave the class unusable.
        setStatus({ kind: "error", text: session.game.customOn ? `${text}. One of your mods in tf/custom may be the cause: try the game's own files.` : text })
      })
    return () => {
      live = false
    }
  }, [session, cls, preview.team, useCustom])

  // A new class starts on "all weapons", showing its first group.
  React.useEffect(() => {
    setTarget("all")
    setShown(null)
  }, [cls])

  const groups = classData?.cls === cls ? classData.groups : []
  const shownId = target !== "all" ? target : (shown ?? groups[0]?.id ?? null)
  const group = groups.find((g) => g.id === shownId) ?? groups[0] ?? null

  /** The group's first weapon with a model, stock first: what the preview shows. */
  const weapon = React.useMemo(() => group?.weapons.find((w) => w.model) ?? null, [group])

  React.useEffect(() => {
    setSeqLabel(group?.idle?.label ?? null)
    cycle.current = 0
  }, [group])

  React.useEffect(() => {
    if (!session || !weapon) {
      setWeaponModel(null)
      return
    }
    let live = true
    session.loadWeapon(weapon.model, preview.team).then((m) => live && setWeaponModel(m))
    return () => {
      live = false
    }
  }, [session, weapon, preview.team, useCustom])

  const classSettings: ClassSettings = settings[cls] ?? { all: ZERO, groups: {} }
  const ownSettings = target !== "all" ? classSettings.groups[target] : undefined
  const editing: Placement = target === "all" ? classSettings.all : (ownSettings ?? classSettings.all)
  /** What the shown group is moved by in the preview. */
  const applied: Placement = (group && classSettings.groups[group.id]) ?? classSettings.all
  const seq: SeqDesc | null = group?.seqs.find((s) => s.label === seqLabel) ?? group?.idle ?? null

  /** Sets the placement of "all" or of one group. */
  function place(id: string, next: Placement) {
    setSettings((all) => {
      const current = all[cls] ?? { all: ZERO, groups: {} }
      const updated: ClassSettings =
        id === "all" ? { ...current, all: next } : { ...current, groups: { ...current.groups, [id]: next } }
      return { ...all, [cls]: updated }
    })
    setGenerated(null)
  }
  const setPlacement = (next: Placement) => place(target, next)

  // Centering is measured from the weapon on screen, so it's for the weapon
  // being viewed: with "All weapons" selected, that weapon's group gets its
  // own place.
  const [centering, setCentering] = React.useState(false)
  async function center() {
    if (!session || !group) return
    setCentering(true)
    try {
      const minOffset = preview.minimal ? (weapon?.minOffset ?? null) : null
      const placement = await session.centered(cls, group, applied, viewmodelFov(preview.fov, preview.aspect), preview.aspect, minOffset)
      if (placement) {
        place(group.id, placement)
        setTarget(group.id)
        setShown(group.id)
      }
    } finally {
      setCentering(false)
    }
  }

  /** Reset: "All weapons" back to where the game puts them, a group back with All weapons. */
  function reset() {
    if (target === "all") place("all", ZERO)
    else {
      setSettings((all) => {
        const current = all[cls]
        if (!current) return all
        const { [target]: _, ...rest } = current.groups
        return { ...all, [cls]: { ...current, groups: rest } }
      })
      setGenerated(null)
    }
  }

  // Reset all asks once more; the question goes away after three seconds.
  const [confirmReset, setConfirmReset] = React.useState(false)
  React.useEffect(() => {
    if (!confirmReset) return
    const timer = setTimeout(() => setConfirmReset(false), 3000)
    return () => clearTimeout(timer)
  }, [confirmReset])
  React.useEffect(() => setConfirmReset(false), [cls])
  function resetAll() {
    if (!confirmReset) {
      setConfirmReset(true)
      return
    }
    setConfirmReset(false)
    setSettings((all) => {
      const { [cls]: _, ...rest } = all
      return rest
    })
    setGenerated(null)
  }

  // Drawing: the pose at this point in the sequence, moved and placed as in game.
  const draw = React.useCallback(() => {
    const r = renderer.current
    if (!r || !classData) return
    const anims = classData.anims
    const pose = seq ? sequencePose(anims, seq, cycle.current) : null
    const transform: Mat34 | null = isZero(applied) ? null : placementMatrix(applied)
    const bones = armsBones(classData.arms.mdl, anims, pose, transform)
    const minOffset = preview.minimal ? (weapon?.minOffset ?? null) : null
    const place = viewPlacement(minOffset, preview.flip)
    const items = []
    // The weapon as the hands hold it: none of what follows no bone of theirs (the Thermal Thruster's backpack).
    for (const model of [classData.arms, weaponModel && heldPart(weaponModel, classData.arms.mdl)]) {
      if (!model) continue
      const b = model === classData.arms ? bones : mergedBones(model.mdl, classData.arms.mdl, bones)
      const positions = new Float32Array(model.geo.positions.length)
      const normals = new Float32Array(model.geo.normals.length)
      skin(model, b, place, positions, normals)
      items.push({ model, positions, normals })
    }
    r.draw(items, viewmodelFov(preview.fov, preview.aspect))
  }, [classData, weaponModel, seq, applied, preview, weapon])

  // The renderer lives as long as its canvas does.
  // WebGL 2 where the browser has it; otherwise (hardware acceleration off,
  // a blocklisted graphics driver) the slower software renderer.
  const [glError, setGlError] = React.useState<string | null>(null)
  const [software, setSoftware] = React.useState(false)
  const attachCanvas = React.useCallback((el: HTMLCanvasElement | null) => {
    canvas.current = el
    renderer.current?.dispose()
    renderer.current = null
    if (!el) return
    try {
      // ?software, in development, tries the fallback on a browser that has WebGL.
      if (import.meta.env.DEV && location.search.includes("software")) throw new Error("software")
      renderer.current = new ViewmodelRenderer(el)
      setSoftware(false)
      setGlError(null)
    } catch {
      try {
        renderer.current = new SoftwareRenderer(el)
        setSoftware(true)
        setGlError(null)
      } catch (error) {
        setGlError((error as Error).message)
      }
    }
  }, [])

  // Playback: the sequence at its own frame rate, looping.
  React.useEffect(() => {
    if (!classData) return
    draw()
    if (!playing || !seq) return
    const anim = classData.anims.anims[seq.anims[0]]
    const duration = anim && anim.numframes > 1 ? (anim.numframes - 1) / (anim.fps || 30) : 0
    if (!duration) return
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      cycle.current = (cycle.current + (now - last) / 1000 / duration) % 1
      last = now
      draw()
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [draw, playing, seq, classData])

  React.useEffect(() => {
    const el = canvas.current
    if (!el) return
    const observer = new ResizeObserver(() => draw())
    observer.observe(el)
    return () => observer.disconnect()
  }, [draw])

  async function generate() {
    if (!session) return
    setGenerating(true)
    try {
      const { vpk, classes, name } = await session.generate(settings)
      if (!classes.length) {
        setGenerated("Nothing's moved yet: every class is where the game puts it.")
        return
      }
      const url = URL.createObjectURL(new Blob([vpk as BlobPart], { type: "application/octet-stream" }))
      const a = document.createElement("a")
      a.href = url
      a.download = name
      a.style.display = "none"
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setGenerated(`Moved the ${classes.map((c) => CLASS_NAMES[c]).join(", ")}.` + rivalNote(session, classes, useCustom))
    } catch (error) {
      setGenerated(`Couldn't make it: ${(error as Error).message}`)
    } finally {
      setGenerating(false)
    }
  }

  const command = `viewmodel_fov ${fmt(preview.fov)}; tf_use_min_viewmodels ${preview.minimal ? 1 : 0}; cl_flipviewmodels ${preview.flip ? 1 : 0}`
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }

  const changedClasses = CLASSES.filter((c) => {
    const s = settings[c]
    return s && (!isZero(s.all) || Object.values(s.groups).some((p) => !isZero(p)))
  })
  const fileName = session?.fileName(changedClasses) ?? "modworks_viewmodels.vpk"

  const label = "text-xs font-medium text-[#74747c]"
  const segment = (active: boolean) =>
    cn(
      "h-8 flex-1 rounded-[5px] px-2 text-[13px] font-medium transition-colors",
      active ? "bg-[#3a3a42] text-foreground" : "text-muted-foreground hover:bg-white/7 hover:text-foreground"
    )
  const field =
    "h-8 min-w-0 rounded-md bg-[#151518] px-2 text-[13px] ring-1 ring-[#323239] outline-none placeholder:text-[#6a6a6a] focus:ring-[#46464e]"
  const groupName = (weapons: TfWeapon[]) => {
    const names = [...new Set(weapons.map((w) => w.name))]
    return names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ")
  }

  if (!session) {
    return (
      <div className="flex flex-col items-start gap-4 rounded-lg bg-card p-6 ring-1 ring-border">
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="text-base font-semibold">Open your Team Fortress 2 folder</h2>
          <p className="text-sm/relaxed text-muted-foreground">
            The editor reads the viewmodels, weapons and animations from your own copy of the game, so the preview is the real
            thing and the file it makes matches your version. Mods in your <code>tf/custom</code> folder that change them are
            built on too, as the game loads them. Everything stays in this browser: nothing is uploaded.
          </p>
          <p className="text-sm/relaxed text-muted-foreground">
            Pick the <code>tf</code> folder, usually{" "}
            <code>C:\Program Files (x86)\Steam\steamapps\common\Team Fortress 2\tf</code>. Your browser will ask to
            "upload" it: that only lets this page read the files, and nothing leaves your computer.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            className="h-9 bg-(--mod) px-4 text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"
            onClick={() => folderInput.current?.click()}
            disabled={status.kind === "loading"}
          >
            Choose the tf folder
          </Button>
        </div>
        <input
          ref={folderInput}
          type="file"
          className="hidden"
          {...({ webkitdirectory: "", directory: "" } as object)}
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ""
            if (files.length) openLookup(lookupFromFiles(files))
          }}
        />
        {status.kind === "loading" && <p className="text-sm text-muted-foreground">{status.text}</p>}
        {status.kind === "error" && <p className="text-sm text-[#f87171]">{status.text}</p>}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
          {CLASSES.map((c) => {
            const s = settings[c]
            const moved = s && (!isZero(s.all) || Object.values(s.groups).some((p) => !isZero(p)))
            return (
              <button key={c} type="button" className={cn(segment(cls === c), "relative min-w-[4.5rem]")} onClick={() => setCls(c)}>
                {CLASS_NAMES[c]}
                {moved && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-(--mod)" aria-label="moved" />}
              </button>
            )
          })}
        </div>

        <div className="rounded-lg bg-card p-4 ring-1 ring-border">
          <div
            className="relative mx-auto overflow-hidden bg-[linear-gradient(180deg,#46525c_0%,#5b6670_48%,#4a4a3e_52%,#3b3a31_100%)]"
            style={{ aspectRatio: preview.aspect, width: `${preview.size}%` }}
          >
            <canvas ref={attachCanvas} className="absolute inset-0 block size-full" aria-label="Viewmodel preview" />
            <div className="pointer-events-none absolute top-1/2 left-1/2 size-4 -translate-x-1/2 -translate-y-1/2" aria-hidden="true">
              <div className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-white/80" />
              <div className="absolute top-0 left-1/2 h-full w-px -translate-x-1/2 bg-white/80" />
            </div>
            {status.kind === "loading" && (
              <div className="absolute inset-0 grid place-items-center bg-black/30 text-sm text-white">{status.text}</div>
            )}
            <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-md bg-[#25252b]/90 p-0.5 ring-1 ring-[#37373f]">
              <select
                value={seq?.label ?? ""}
                onChange={(event) => {
                  setSeqLabel(event.target.value)
                  cycle.current = 0
                  setPlaying(true)
                }}
                className="h-7 max-w-48 min-w-0 bg-transparent px-1.5 text-[13px] outline-none [&>option]:bg-[#1e1e22]"
                aria-label="Animation"
              >
                {group?.seqs.map((s) => (
                  <option key={s.label} value={s.label}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setPlaying(!playing)}
                className="h-7 rounded-[5px] px-2.5 text-[13px] font-medium text-muted-foreground hover:bg-white/7 hover:text-foreground"
              >
                {playing ? "Pause" : "Play"}
              </button>
            </div>
          </div>
          {/* The preview's size: smaller leaves room for the controls, and it keeps its shape. */}
          <div className="mx-auto mt-3 flex w-full max-w-sm items-center gap-3">
            <span className={cn(label, "shrink-0")}>Preview size</span>
            <input
              type="range"
              min={30}
              max={100}
              step={5}
              value={preview.size}
              onChange={(event) => setPreview({ ...preview, size: Number(event.target.value) })}
              className="min-w-0 flex-1 accent-(--mod)"
              aria-label="Preview size"
            />
            <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{preview.size}%</span>
          </div>
          {status.kind === "error" && <p className="mt-3 text-sm text-[#f87171]">{status.text}</p>}
          {glError && <p className="mt-3 text-sm text-[#f87171]">The preview can't draw here: {glError}</p>}
          {software && (
            <p className="mt-3 text-xs/relaxed text-muted-foreground">
              Your browser has WebGL turned off, so the preview is drawn without your graphics card: plainer and a little
              slower, but placed the same. Turning on hardware acceleration in your browser's settings brings back the full
              preview.
            </p>
          )}
        </div>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <div className="flex items-center justify-between">
            <p className={label}>Weapons</p>
            <span className="text-xs text-muted-foreground">Weapons that share animations move together</span>
          </div>
          <div className="grid grid-cols-1 gap-1 @2xl/main:grid-cols-2">
            <button
              type="button"
              onClick={() => setTarget("all")}
              className={cn(
                "flex items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-[13px] ring-1 transition-colors",
                target === "all" ? "bg-[#3a3a42] ring-[#46464e]" : "ring-[#2c2c33] hover:bg-white/5"
              )}
            >
              <span className="font-medium">All weapons</span>
              {!isZero(classSettings.all) && <span className="text-xs text-(--mod)">moved</span>}
            </button>
            {groups.map((g) => {
              const own = classSettings.groups[g.id]
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setTarget(g.id)
                    setShown(g.id)
                  }}
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-[13px] ring-1 transition-colors",
                    target === g.id ? "bg-[#3a3a42] ring-[#46464e]" : "ring-[#2c2c33] hover:bg-white/5",
                    target === "all" && shownId === g.id && "ring-[#46464e]"
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{groupName(g.weapons)}</span>
                    <span className="block text-xs text-muted-foreground capitalize">{g.weapons[0].slot}</span>
                  </span>
                  {own && <span className="shrink-0 text-xs text-(--mod)">own</span>}
                </button>
              )
            })}
          </div>
        </section>
      </div>

      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <div className="flex items-center justify-between gap-2">
            <p className={label}>{target === "all" ? `All ${CLASS_NAMES[cls]} weapons` : group ? groupName(group.weapons) : ""}</p>
          </div>
          {target !== "all" && !ownSettings && (
            <p className="text-xs/relaxed text-muted-foreground">Follows All weapons. Move a slider to give these their own place.</p>
          )}
          {SLIDERS.map(({ key, label: name, unit, range, step }) => (
            <div key={key} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px]">{name}</span>
                <span className="flex items-center gap-1">
                  <input
                    type="number"
                    step={step}
                    value={fmt(editing[key])}
                    onChange={(event) => {
                      const v = Number(event.target.value)
                      if (Number.isFinite(v)) setPlacement({ ...editing, [key]: v })
                    }}
                    className={cn(field, "h-7 w-20 text-right tabular-nums")}
                    aria-label={`${name}${unit ? " in degrees" : ""}`}
                  />
                  <span className="w-2 text-xs text-muted-foreground">{unit}</span>
                </span>
              </div>
              <input
                type="range"
                min={-range}
                max={range}
                step={step}
                value={editing[key]}
                onChange={(event) => setPlacement({ ...editing, [key]: Number(event.target.value) })}
                onDoubleClick={() => setPlacement({ ...editing, [key]: 0 })}
                className="w-full accent-(--mod)"
                aria-label={name}
              />
            </div>
          ))}
          <Button variant="secondary" className="bg-[#29292f]" onClick={center} disabled={centering || !group}>
            {centering ? "Centering…" : "Center weapon"}
          </Button>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1 bg-[#29292f]" onClick={reset}>
              Reset
            </Button>
            <Button
              variant="secondary"
              className={cn(
                "flex-1",
                confirmReset ? "bg-[#e5484d] text-white hover:bg-[#d13d42]" : "bg-[#29292f]"
              )}
              onClick={resetAll}
            >
              {confirmReset ? "Are you sure?" : "Reset all"}
            </Button>
          </div>
          <p className="text-xs/relaxed text-muted-foreground">
            Center weapon points a gun's barrel straight ahead, levels it and puts the muzzle under the crosshair, keeping
            your Forward, Up and Pitch; other weapons are centred by what's on screen. Reset puts{" "}
            {target === "all" ? "All weapons back where the game has them" : "these back with All weapons"}; Reset all does
            that for every {CLASS_NAMES[cls]} weapon. Double-click a slider to zero it. Turns are about your eye.
          </p>
        </section>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Preview</p>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[13px]">viewmodel_fov</span>
              <input
                type="number"
                value={preview.fov}
                min={0.1}
                max={179.9}
                onChange={(event) => {
                  const v = Number(event.target.value)
                  if (Number.isFinite(v)) setPreview({ ...preview, fov: Math.min(179.9, Math.max(0.1, v)) })
                }}
                className={cn(field, "h-7 w-20 text-right tabular-nums")}
                aria-label="viewmodel_fov"
              />
            </div>
            <input
              type="range"
              min={54}
              max={90}
              step={1}
              value={preview.fov}
              onChange={(event) => setPreview({ ...preview, fov: Number(event.target.value) })}
              className="w-full accent-(--mod)"
              aria-label="viewmodel_fov slider"
            />
          </div>
          <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
            {ASPECTS.map((a) => (
              <button key={a.label} type="button" className={segment(Math.abs(preview.aspect - a.value) < 0.01)} onClick={() => setPreview({ ...preview, aspect: a.value })}>
                {a.label}
              </button>
            ))}
          </div>
          <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
            <button type="button" className={segment(preview.minimal)} onClick={() => setPreview({ ...preview, minimal: !preview.minimal })} aria-pressed={preview.minimal}>
              Minimal
            </button>
            <button type="button" className={segment(preview.flip)} onClick={() => setPreview({ ...preview, flip: !preview.flip })} aria-pressed={preview.flip}>
              Flipped
            </button>
            <button type="button" className={segment(false)} onClick={() => setPreview({ ...preview, team: preview.team ? 0 : 1 })}>
              {preview.team ? "BLU" : "RED"}
            </button>
          </div>
          <p className="text-xs/relaxed text-muted-foreground">These are your game's own settings, not part of the file. To match them in game:</p>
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

        <CustomFolder session={session} cls={cls} useCustom={useCustom} onChange={chooseCustom} />

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Generate</p>
          <Button
            className="h-9 bg-(--mod) text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"
            onClick={generate}
            disabled={generating || !changedClasses.length}
          >
            <DownloadSimpleIcon />
            <span className="truncate">{generating ? "Generating…" : `Generate ${fileName}`}</span>
          </Button>
          <p className="text-xs/relaxed text-muted-foreground">
            {changedClasses.length
              ? `Moves the ${changedClasses.map((c) => CLASS_NAMES[c]).join(", ")}. Put the file in tf/custom and restart TF2.`
              : "Move a class's viewmodel first."}
          </p>
          {generated && <p className="text-xs/relaxed text-foreground">{generated}</p>}
        </section>
      </div>
    </div>
  )
}
