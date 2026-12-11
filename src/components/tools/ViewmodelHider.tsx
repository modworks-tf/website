import * as React from "react"
import { Button } from "@/components/ui/button"
import { DownloadSimpleIcon } from "@/components/ui/icons"
import { cn } from "@/lib/utils"
import { lookupFromFiles, MissingFile, type FileLookup } from "@/lib/source/game"
import { hideHands, type HandsRig } from "@/lib/source/hands"
import { concat, type Mat34 } from "@/lib/source/math"
import type { SeqDesc } from "@/lib/source/mdl"
import { CLASSES, type TfClass, type TfWeapon } from "@/lib/source/tf-items"
import { armsBones, heldPart, mergedBones, sequencePose, skin, viewmodelFov, viewPlacement, type LoadedModel } from "@/lib/source/viewmodel"
import { CLASS_NAMES, CustomFolder, rivalNote } from "./viewmodel/CustomFolder"
import { keepsHands, movesClass, UNTOUCHED as HANDS_UNTOUCHED, type HandsSettings } from "./hands/session"
import { heldGroups, HIDDEN_ROOT, hides, HiderSession, hidesAny, isInspect, modeOf, MODES, UNTOUCHED, type ClassChoice, type HiderSettings, type Mode } from "./hider/session"
import { ViewmodelRenderer, type PreviewRenderer } from "./viewmodel/renderer"
import { isZero, placementMatrix, ZERO, type ClassData, type Placement, type Settings as ViewmodelSettings } from "./viewmodel/session"
import { SoftwareRenderer } from "./viewmodel/software"

/**
 * The Viewmodel Hider: competitive viewmodels made in the browser. Reads the
 * player's own TF2 files (nothing is uploaded), lets them pick, per class and
 * weapon, which viewmodels are shown, hidden, or shown only while inspecting,
 * previews it as the game draws it, and writes a .vpk with the class
 * animations that hide them. Hydrated (client:load).
 */

const STORE = "modworks:hider"
/** Where the Viewmodel Editor and No Hands keep their settings, which this file can carry too. */
const VIEWMODEL_STORE = "modworks:viewmodels"
const HANDS_STORE = "modworks:nohands"
const ASPECTS = [
  { label: "4:3", value: 4 / 3 },
  { label: "16:10", value: 16 / 10 },
  { label: "16:9", value: 16 / 9 },
  { label: "21:9", value: 64 / 27 },
]

interface Preview {
  fov: number
  aspect: number
  team: 0 | 1
}

const PREVIEW: Preview = { fov: 54, aspect: 16 / 9, team: 0 }

type Status = { kind: "idle" } | { kind: "loading"; text: string } | { kind: "error"; text: string } | { kind: "ready" }

function readStored<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null")?.settings ?? null
  } catch {
    return null
  }
}

export function ViewmodelHider() {
  const [status, setStatus] = React.useState<Status>({ kind: "idle" })
  const [session, setSession] = React.useState<HiderSession | null>(null)
  const [cls, setCls] = React.useState<TfClass>("scout")
  const [classData, setClassData] = React.useState<ClassData | null>(null)
  const [rig, setRig] = React.useState<HandsRig | null>(null)
  const [shownId, setShownId] = React.useState<string | null>(null)
  const [weaponModel, setWeaponModel] = React.useState<LoadedModel | null>(null)
  const [seqLabel, setSeqLabel] = React.useState<string | null>(null)
  /** The weapon of the group in the preview, by name. */
  const [weaponName, setWeaponName] = React.useState<string | null>(null)
  const [playing, setPlaying] = React.useState(true)
  const [settings, setSettings] = React.useState<HiderSettings>({})
  const [preview, setPreview] = React.useState<Preview>(PREVIEW)
  const [moves, setMoves] = React.useState<ViewmodelSettings | null>(null)
  /** Whether the mods in tf/custom are built on, as the game would load them, or left out. */
  const [useCustom, setUseCustom] = React.useState(true)
  const [hands, setHands] = React.useState<HandsSettings | null>(null)
  const [includeMoves, setIncludeMoves] = React.useState(true)
  const [includeHands, setIncludeHands] = React.useState(false)
  const [applying, setApplying] = React.useState(false)
  const [generating, setGenerating] = React.useState(false)
  const [generated, setGenerated] = React.useState<string | null>(null)

  const canvas = React.useRef<HTMLCanvasElement>(null)
  const renderer = React.useRef<PreviewRenderer | null>(null)
  const cycle = React.useRef(0)
  const folderInput = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "null")
      if (saved) {
        setSettings(saved.settings ?? {})
        setPreview({ ...PREVIEW, ...saved.preview })
        if (typeof saved.includeMoves === "boolean") setIncludeMoves(saved.includeMoves)
        if (typeof saved.includeHands === "boolean") setIncludeHands(saved.includeHands)
        if (saved.custom === false) setUseCustom(false)
      }
    } catch {}
    const vm = readStored<ViewmodelSettings>(VIEWMODEL_STORE)
    setMoves(vm && CLASSES.some((c) => movesClass(vm[c])) ? vm : null)
    setHands(readStored<HandsSettings>(HANDS_STORE))
  }, [])

  React.useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ settings, preview, includeMoves, includeHands, custom: useCustom }))
    } catch {}
  }, [settings, preview, includeMoves, includeHands, useCustom])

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
      const next = await HiderSession.open(lookup)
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
    if (import.meta.env.DEV) (window as any).__viewmodelHiderOpen = openLookup
  })

  const carriedHands = includeHands && hands ? hands : null
  const carriedMoves = includeMoves && moves ? moves : null

  // The class: its arms, animations and weapon groups, and its hands when No Hands is carried.
  React.useEffect(() => {
    if (!session) return
    let live = true
    setStatus({ kind: "loading", text: `Loading the ${CLASS_NAMES[cls]}…` })
    Promise.all([session.vm.loadClass(cls, preview.team), carriedHands ? session.hands.rig(cls) : null])
      .then(([data, r]) => {
        if (!live) return
        setClassData(data)
        setRig(r)
        setStatus({ kind: "ready" })
      })
      .catch((error) => {
        if (!live) return
        const text = (error as Error).message
        // A broken mod in tf/custom shouldn't leave the class unusable.
        setStatus({ kind: "error", text: session.vm.game.customOn ? `${text}. One of your mods in tf/custom may be the cause: try the game's own files.` : text })
      })
    return () => {
      live = false
    }
  }, [session, cls, preview.team, !!carriedHands, useCustom])

  React.useEffect(() => setShownId(null), [cls])

  const groups = React.useMemo(() => (classData?.cls === cls ? heldGroups(classData) : []), [classData, cls])
  const group = groups.find((g) => g.id === shownId) ?? groups[0] ?? null
  /** The group's weapons with a model, one per name: what the preview can show. */
  const showable = React.useMemo(() => {
    const seen = new Set<string>()
    return (group?.weapons ?? []).filter((w) => w.model && !seen.has(w.name) && seen.add(w.name))
  }, [group])
  const weapon = showable.find((w) => w.name === weaponName) ?? showable[0] ?? null

  React.useEffect(() => {
    setSeqLabel(group?.idle?.label ?? null)
    setWeaponName(null)
    cycle.current = 0
  }, [group])

  React.useEffect(() => {
    if (!session || !weapon) {
      setWeaponModel(null)
      return
    }
    let live = true
    session.vm.loadWeapon(weapon.model, preview.team).then((m) => live && setWeaponModel(m))
    return () => {
      live = false
    }
  }, [session, weapon, preview.team, useCustom])

  const choice: ClassChoice = settings[cls] ?? UNTOUCHED
  const groupMode: Mode = group ? modeOf(choice, group.id) : choice.all
  const seq: SeqDesc | null = group?.seqs.find((s) => s.label === seqLabel) ?? group?.idle ?? null
  const seqHidden = !!seq && hides(groupMode, seq)
  const inspectSeq = group?.seqs.find(isInspect) ?? null
  const handsHidden = !!carriedHands && !!group && !keepsHands(carriedHands[cls] ?? HANDS_UNTOUCHED, group.id)
  /** Where the Viewmodel Editor moves the shown group, when its settings are carried. */
  const placement: Placement = (group && carriedMoves?.[cls]?.groups[group.id]) ?? carriedMoves?.[cls]?.all ?? ZERO

  function update(next: (current: ClassChoice) => ClassChoice) {
    setSettings((all) => ({ ...all, [cls]: next(all[cls] ?? UNTOUCHED) }))
    setGenerated(null)
  }
  /** One group's choice; one that matches All weapons goes back to following it. */
  function setGroup(id: string, mode: Mode) {
    update((current) => {
      const { [id]: _, ...rest } = current.groups
      return { ...current, groups: mode === current.all ? rest : { ...rest, [id]: mode } }
    })
  }
  const setAll = (mode: Mode) => update(() => ({ all: mode, groups: {} }))

  /** Sets every class at once. */
  async function preset(kind: "hide" | "show" | "inspect" | "melee") {
    if (!session) return
    if (kind !== "melee") {
      setSettings(Object.fromEntries(CLASSES.map((c) => [c, { all: kind, groups: {} }])))
      setGenerated(null)
      return
    }
    setApplying(true)
    try {
      const datas = await Promise.all(CLASSES.map((c) => session.vm.loadClass(c, 0)))
      const next: HiderSettings = {}
      CLASSES.forEach((c, i) => {
        const melee = heldGroups(datas[i]).filter((g) => g.weapons.some((w) => w.slot === "melee"))
        next[c] = { all: "hide", groups: Object.fromEntries(melee.map((g) => [g.id, "show" as Mode])) }
      })
      setSettings(next)
      setGenerated(null)
    } finally {
      setApplying(false)
    }
  }

  // Drawing: the pose at this point in the sequence, carried out of view as the file will carry it.
  const draw = React.useCallback(() => {
    const r = renderer.current
    if (!r || !classData) return
    const anims = classData.anims
    let pose = seq ? sequencePose(anims, seq, cycle.current) : null
    if (pose && rig && handsHidden) pose = hideHands(rig, pose)
    let transform: Mat34 | null = isZero(placement) ? null : placementMatrix(placement)
    if (seqHidden) transform = transform ? concat(HIDDEN_ROOT, transform) : HIDDEN_ROOT
    const bones = armsBones(classData.arms.mdl, anims, pose, transform)
    const place = viewPlacement(null, false)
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
  }, [classData, weaponModel, seq, rig, handsHidden, seqHidden, placement, preview])

  // WebGL 2 where the browser has it; otherwise the slower software renderer.
  const [glError, setGlError] = React.useState<string | null>(null)
  const [software, setSoftware] = React.useState(false)
  const attachCanvas = React.useCallback((el: HTMLCanvasElement | null) => {
    canvas.current = el
    renderer.current?.dispose()
    renderer.current = null
    if (!el) return
    try {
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
      const { vpk, hidden, carried, name } = await session.generate(settings, carriedHands, carriedMoves)
      if (!hidden.length && !carried.length) {
        setGenerated("Every viewmodel is shown, so there's nothing to make.")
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
      const parts = []
      if (hidden.length) parts.push(`Hides viewmodels on the ${hidden.map((c) => CLASS_NAMES[c]).join(", ")}.`)
      if (carried.length) parts.push(`Carries your other settings for the ${carried.map((c) => CLASS_NAMES[c]).join(", ")}.`)
      setGenerated(parts.join(" ") + rivalNote(session.vm, [...hidden, ...carried], useCustom))
    } catch (error) {
      setGenerated(`Couldn't make it: ${(error as Error).message}`)
    } finally {
      setGenerating(false)
    }
  }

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
            The tool reads the viewmodels, weapons and animations from your own copy of the game, so the preview is the real
            thing and the file it makes matches your version. Everything stays in this browser: nothing is uploaded, and
            nothing needs installing, so it works on Windows, Linux, macOS and the Steam Deck alike.
          </p>
          <p className="text-sm/relaxed text-muted-foreground">
            Pick the <code>tf</code> folder, usually{" "}
            <code>C:\Program Files (x86)\Steam\steamapps\common\Team Fortress 2\tf</code> on Windows or{" "}
            <code>~/.local/share/Steam/steamapps/common/Team Fortress 2/tf</code> on Linux. Your browser will ask to "upload"
            it: that only lets this page read the files, and nothing leaves your computer.
          </p>
        </div>
        <Button
          className="h-9 bg-(--mod) px-4 text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"
          onClick={() => folderInput.current?.click()}
          disabled={status.kind === "loading"}
        >
          Choose the tf folder
        </Button>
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

  const hiddenCount = groups.filter((g) => modeOf(choice, g.id) !== "show").length
  const allMode: Mode | null = groups.length && groups.every((g) => modeOf(choice, g.id) === choice.all) ? choice.all : null

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
          {CLASSES.map((c) => (
            <button key={c} type="button" className={cn(segment(cls === c), "relative min-w-[4.5rem]")} onClick={() => setCls(c)}>
              {CLASS_NAMES[c]}
              {/* A dot where the class hides something. */}
              {hidesAny(settings[c] ?? UNTOUCHED) && (
                <span className="absolute top-1 right-1 size-1.5 rounded-full bg-(--mod)" aria-label="hides viewmodels" />
              )}
            </button>
          ))}
        </div>

        <div className="rounded-lg bg-card p-4 ring-1 ring-border">
          <div
            className="relative mx-auto w-full overflow-hidden bg-[linear-gradient(180deg,#46525c_0%,#5b6670_48%,#4a4a3e_52%,#3b3a31_100%)] @4xl/main:w-[80%]"
            style={{ aspectRatio: preview.aspect }}
          >
            <canvas ref={attachCanvas} className="absolute inset-0 block size-full" aria-label="Viewmodel preview" />
            <div className="pointer-events-none absolute top-1/2 left-1/2 size-4 -translate-x-1/2 -translate-y-1/2" aria-hidden="true">
              <div className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-white/80" />
              <div className="absolute top-0 left-1/2 h-full w-px -translate-x-1/2 bg-white/80" />
            </div>
            {seqHidden && status.kind !== "loading" && (
              <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
                <span className="rounded-md bg-[#25252b]/90 px-2.5 py-1 text-xs text-muted-foreground ring-1 ring-[#37373f]">
                  Hidden in game{groupMode === "inspect" && inspectSeq ? ": pick an inspect animation to see it come back" : ""}
                </span>
              </div>
            )}
            {status.kind === "loading" && (
              <div className="absolute inset-0 grid place-items-center bg-black/30 text-sm text-white">{status.text}</div>
            )}
            <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-md bg-[#25252b]/90 p-0.5 ring-1 ring-[#37373f]">
              {showable.length > 1 && (
                <select
                  value={weapon?.name ?? ""}
                  onChange={(event) => setWeaponName(event.target.value)}
                  className="h-7 max-w-40 min-w-0 bg-transparent px-1.5 text-[13px] outline-none [&>option]:bg-[#1e1e22]"
                  aria-label="Weapon"
                >
                  {showable.map((w) => (
                    <option key={w.name} value={w.name}>
                      {w.name}
                    </option>
                  ))}
                </select>
              )}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={label}>
              {CLASS_NAMES[cls]} weapons{groups.length ? ` · ${hiddenCount} of ${groups.length} hidden` : ""}
            </p>
            <span className="text-xs text-muted-foreground">Weapons that share animations go together</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md px-3 py-2 ring-1 ring-[#2c2c33]">
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">All weapons</span>
              <span className="block text-xs text-muted-foreground">Sets every {CLASS_NAMES[cls]} weapon at once</span>
            </span>
            <ModePicker mode={allMode} onChange={setAll} label={`All ${CLASS_NAMES[cls]} weapons`} />
          </div>
          <div className="flex flex-col gap-1">
            {groups.map((g) => {
              const mode = modeOf(choice, g.id)
              const name = groupName(g.weapons)
              return (
                <div
                  key={g.id}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md py-1.5 pr-1.5 pl-3 ring-1 transition-colors",
                    group?.id === g.id ? "bg-[#3a3a42] ring-[#46464e]" : "ring-[#2c2c33] hover:bg-white/5"
                  )}
                >
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setShownId(g.id)}>
                    <span className="block truncate text-[13px]">{name}</span>
                    <span className="block text-xs text-muted-foreground capitalize">{g.weapons[0].slot}</span>
                  </button>
                  <ModePicker
                    mode={mode}
                    onChange={(m) => {
                      setGroup(g.id, m)
                      setShownId(g.id)
                    }}
                    noInspect={!g.seqs.some(isInspect)}
                    label={name}
                  />
                </div>
              )
            })}
          </div>
        </section>
      </div>

      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Every class</p>
          <div className="flex flex-col gap-1.5">
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => preset("hide")}>
              Hide everything
            </Button>
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => preset("melee")} disabled={applying}>
              {applying ? "Applying…" : "Hide all but melee"}
            </Button>
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => preset("inspect")}>
              Inspect only
            </Button>
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => preset("show")}>
              Show everything
            </Button>
          </div>
          <p className="text-xs/relaxed text-muted-foreground">
            A starting point for all nine classes; then set weapons one by one. Inspect only hides every viewmodel but
            brings it back while you inspect.
          </p>
        </section>

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Preview</p>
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
          <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
            {ASPECTS.map((a) => (
              <button key={a.label} type="button" className={segment(Math.abs(preview.aspect - a.value) < 0.01)} onClick={() => setPreview({ ...preview, aspect: a.value })}>
                {a.label}
              </button>
            ))}
            <button type="button" className={segment(false)} onClick={() => setPreview({ ...preview, team: preview.team ? 0 : 1 })}>
              {preview.team ? "BLU" : "RED"}
            </button>
          </div>
        </section>

        <CustomFolder session={session.vm} cls={cls} useCustom={useCustom} onChange={chooseCustom} />

        <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
          <p className={label}>Generate</p>
          {moves && (
            <Carry
              checked={includeMoves}
              onChange={(v) => {
                setIncludeMoves(v)
                setGenerated(null)
              }}
              title="Include my Viewmodel Editor positions"
              note="Then take your Viewmodel Editor .vpk out of tf/custom."
            />
          )}
          {hands && (
            <Carry
              checked={includeHands}
              onChange={(v) => {
                setIncludeHands(v)
                setGenerated(null)
              }}
              title="Include my No Hands choices"
              note="Hides hands where your No Hands file does. Then take your No Hands .vpk out of tf/custom."
            />
          )}
          {(moves || hands) && (
            <p className="text-xs/relaxed text-muted-foreground">
              These files all replace the same animations and TF2 only loads one, so this file can carry the others.
            </p>
          )}
          <Button
            className="h-9 bg-(--mod) text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"
            onClick={generate}
            disabled={generating}
          >
            <DownloadSimpleIcon />
            <span className="truncate">
              {generating
                ? "Generating…"
                : `Generate ${session.vm.fileName(
                    CLASSES.filter((c) => hidesAny(settings[c] ?? UNTOUCHED) || !!carriedHands || movesClass(carriedMoves?.[c])),
                    "modworks_viewmodels_hidden.vpk"
                  )}`}
            </span>
          </Button>
          <p className="text-xs/relaxed text-muted-foreground">
            {(() => {
              const hiding = CLASSES.filter((c) => hidesAny(settings[c] ?? UNTOUCHED))
              return hiding.length
                ? `Hides viewmodels on the ${hiding.map((c) => CLASS_NAMES[c]).join(", ")}. Put the file in tf/custom and restart TF2.`
                : "Every viewmodel is shown. Hide something first."
            })()}
          </p>
          {generated && <p className="text-xs/relaxed text-foreground">{generated}</p>}
        </section>
      </div>
    </div>
  )
}

/** Shown, Hidden or Inspect only. `mode` null when the weapons below differ. */
function ModePicker({ mode, onChange, label, noInspect = false }: { mode: Mode | null; onChange: (mode: Mode) => void; label: string; noInspect?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex shrink-0 gap-0.5 rounded-md bg-[#151518] p-0.5 ring-1 ring-[#323239]">
      {MODES.map((m) => {
        const disabled = noInspect && m.value === "inspect"
        return (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={mode === m.value}
            disabled={disabled}
            title={disabled ? "This weapon has no inspect animation" : undefined}
            onClick={() => onChange(m.value)}
            className={cn(
              "h-6 rounded-[4px] px-2 text-xs font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-35",
              mode === m.value
                ? m.value === "show"
                  ? "bg-[#3a3a42] text-foreground"
                  : "bg-(--mod) text-black"
                : "text-muted-foreground enabled:hover:bg-white/7 enabled:hover:text-foreground"
            )}
          >
            {m.label}
          </button>
        )
      })}
    </div>
  )
}

function Carry({ checked, onChange, title, note }: { checked: boolean; onChange: (v: boolean) => void; title: string; note: string }) {
  return (
    <label className="flex items-start gap-2 text-[13px]">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 accent-(--mod)" />
      <span>
        {title}
        <span className="mt-0.5 block text-xs/relaxed text-muted-foreground">{note}</span>
      </span>
    </label>
  )
}
