import * as React from "react"
import { Button } from "@/components/ui/button"
import { DownloadSimpleIcon } from "@/components/ui/icons"
import { cn } from "@/lib/utils"
import { lookupFromFiles, MissingFile, type FileLookup } from "@/lib/source/game"
import { hideHands, type HandsRig } from "@/lib/source/hands"
import type { Mat34 } from "@/lib/source/math"
import type { SeqDesc } from "@/lib/source/mdl"
import { CLASSES, type TfClass, type TfWeapon } from "@/lib/source/tf-items"
import { armsBones, heldPart, mergedBones, sequencePose, skin, viewmodelFov, viewPlacement, type LoadedModel } from "@/lib/source/viewmodel"
import { CLASS_NAMES, CustomFolder, rivalNote } from "./viewmodel/CustomFolder"
import { HandsSession, heldGroups, hidesAny, keepsHands, movesClass, UNTOUCHED, type ClassHands, type HandsSettings } from "./hands/session"
import { ViewmodelRenderer, type PreviewRenderer } from "./viewmodel/renderer"
import { isZero, placementMatrix, ZERO, type ClassData, type Placement, type Settings as ViewmodelSettings } from "./viewmodel/session"
import { SoftwareRenderer } from "./viewmodel/software"

/**
 * No Hands: reads the player's own TF2 files in the browser (nothing is
 * uploaded), lets them pick, per class and weapon, where the viewmodel's
 * hands stay, previews it as the game draws it, and writes a .vpk with the
 * class animations that hide the rest. Hydrated (client:load).
 */

const STORE = "modworks:nohands"
/** Where the Viewmodel Editor keeps its settings, which this file can carry too. */
const VIEWMODEL_STORE = "modworks:viewmodels"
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

function readViewmodelSettings(): ViewmodelSettings | null {
  try {
    const saved = JSON.parse(localStorage.getItem(VIEWMODEL_STORE) ?? "null")
    const settings: ViewmodelSettings | undefined = saved?.settings
    return settings && CLASSES.some((c) => movesClass(settings[c])) ? settings : null
  } catch {
    return null
  }
}

export function NoHands() {
  const [status, setStatus] = React.useState<Status>({ kind: "idle" })
  const [session, setSession] = React.useState<HandsSession | null>(null)
  const [cls, setCls] = React.useState<TfClass>("scout")
  const [classData, setClassData] = React.useState<ClassData | null>(null)
  const [rig, setRig] = React.useState<HandsRig | null>(null)
  /** Every class's data once loaded, for the markers on the class tabs. */
  const [loaded, setLoaded] = React.useState<Partial<Record<TfClass, ClassData>>>({})
  const [shownId, setShownId] = React.useState<string | null>(null)
  const [weaponModel, setWeaponModel] = React.useState<LoadedModel | null>(null)
  const [seqLabel, setSeqLabel] = React.useState<string | null>(null)
  /** The weapon of the group in the preview, by name. */
  const [weaponName, setWeaponName] = React.useState<string | null>(null)
  const [playing, setPlaying] = React.useState(true)
  const [settings, setSettings] = React.useState<HandsSettings>({})
  const [preview, setPreview] = React.useState<Preview>(PREVIEW)
  const [moves, setMoves] = React.useState<ViewmodelSettings | null>(null)
  const [includeMoves, setIncludeMoves] = React.useState(true)
  /** Whether the mods in tf/custom are built on, as the game would load them, or left out. */
  const [useCustom, setUseCustom] = React.useState(true)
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
        if (saved.custom === false) setUseCustom(false)
      }
    } catch {}
    setMoves(readViewmodelSettings())
  }, [])

  React.useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify({ settings, preview, includeMoves, custom: useCustom }))
    } catch {}
  }, [settings, preview, includeMoves, useCustom])

  function chooseCustom(on: boolean) {
    session?.setCustom(on)
    setUseCustom(on)
    setLoaded({})
    setGenerated(null)
  }

  async function openLookup(lookup: FileLookup | null) {
    if (!lookup) {
      setStatus({ kind: "error", text: "That folder doesn't have TF2's game files in it. Pick the tf folder inside Team Fortress 2." })
      return
    }
    setStatus({ kind: "loading", text: "Reading your game files…" })
    try {
      const next = await HandsSession.open(lookup)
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
    if (import.meta.env.DEV) (window as any).__noHandsOpen = openLookup
  })

  // The class: its arms, animations, weapon groups and hands.
  React.useEffect(() => {
    if (!session) return
    let live = true
    setStatus({ kind: "loading", text: `Loading the ${CLASS_NAMES[cls]}…` })
    Promise.all([session.vm.loadClass(cls, preview.team), session.rig(cls)])
      .then(([data, r]) => {
        if (!live) return
        setClassData(data)
        setRig(r)
        setLoaded((all) => ({ ...all, [cls]: data }))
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
  }, [session, cls, preview.team, useCustom])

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

  const classHands: ClassHands = settings[cls] ?? UNTOUCHED
  const groupKeeps = group ? keepsHands(classHands, group.id) : classHands.all
  const seq: SeqDesc | null = group?.seqs.find((s) => s.label === seqLabel) ?? group?.idle ?? null
  const carried = includeMoves && moves ? moves : null
  /** Where the Viewmodel Editor moves the shown group, when its settings are carried. */
  const placement: Placement = (group && carried?.[cls]?.groups[group.id]) ?? carried?.[cls]?.all ?? ZERO

  function update(next: (current: ClassHands) => ClassHands) {
    setSettings((all) => ({ ...all, [cls]: next(all[cls] ?? UNTOUCHED) }))
    setGenerated(null)
  }
  /** One group's choice; one that matches All weapons goes back to following it. */
  function setGroup(id: string, keep: boolean) {
    update((current) => {
      const { [id]: _, ...rest } = current.groups
      return { ...current, groups: keep === current.all ? rest : { ...rest, [id]: keep } }
    })
  }
  const setAll = (keep: boolean) => update(() => ({ all: keep, groups: {} }))

  /** Sets every class at once: no hands, hands everywhere, or hands on melee only. */
  async function preset(kind: "none" | "all" | "melee") {
    if (!session) return
    if (kind !== "melee") {
      const all = kind === "all"
      setSettings(Object.fromEntries(CLASSES.map((c) => [c, { all, groups: {} }])))
      setGenerated(null)
      return
    }
    setApplying(true)
    try {
      const datas = await Promise.all(CLASSES.map((c) => session.vm.loadClass(c, 0)))
      const next: HandsSettings = {}
      CLASSES.forEach((c, i) => {
        const melee = heldGroups(datas[i]).filter((g) => g.weapons.some((w) => w.slot === "melee"))
        next[c] = { all: false, groups: Object.fromEntries(melee.map((g) => [g.id, true])) }
      })
      setSettings(next)
      setLoaded(Object.fromEntries(CLASSES.map((c, i) => [c, datas[i]])))
      setGenerated(null)
    } finally {
      setApplying(false)
    }
  }

  // Drawing: the pose at this point in the sequence, hands hidden as the file will hide them.
  const draw = React.useCallback(() => {
    const r = renderer.current
    if (!r || !classData) return
    const anims = classData.anims
    let pose = seq ? sequencePose(anims, seq, cycle.current) : null
    if (pose && rig && !groupKeeps) pose = hideHands(rig, pose)
    const transform: Mat34 | null = isZero(placement) ? null : placementMatrix(placement)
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
  }, [classData, weaponModel, seq, rig, groupKeeps, placement, preview])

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
      const { vpk, hidden, moved, classes, name } = await session.generate(settings, carried)
      if (!hidden.length && !moved.length) {
        setGenerated("Every weapon keeps its hands, so there's nothing to make.")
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
      if (hidden.length) parts.push(`Hides hands on the ${hidden.map((c) => CLASS_NAMES[c]).join(", ")}.`)
      if (moved.length) parts.push(`Carries your viewmodel positions for the ${moved.map((c) => CLASS_NAMES[c]).join(", ")}.`)
      setGenerated(parts.join(" ") + rivalNote(session.vm, classes, useCustom))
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
            thing and the file it makes matches your version. Everything stays in this browser: nothing is uploaded.
          </p>
          <p className="text-sm/relaxed text-muted-foreground">
            Pick the <code>tf</code> folder, usually{" "}
            <code>C:\Program Files (x86)\Steam\steamapps\common\Team Fortress 2\tf</code>. Your browser will ask to
            "upload" it: that only lets this page read the files, and nothing leaves your computer.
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

  const keptCount = groups.filter((g) => keepsHands(classHands, g.id)).length

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
          {CLASSES.map((c) => {
            const s = settings[c] ?? UNTOUCHED
            // A dot where the class keeps its hands on something.
            const keeps = s.all || Object.values(s.groups).some(Boolean)
            return (
              <button key={c} type="button" className={cn(segment(cls === c), "relative min-w-[4.5rem]")} onClick={() => setCls(c)}>
                {CLASS_NAMES[c]}
                {keeps && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-(--mod)" aria-label="keeps hands" />}
              </button>
            )
          })}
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
            {group && (
              <button
                type="button"
                onClick={() => setGroup(group.id, !groupKeeps)}
                className="absolute right-2 bottom-2 h-8 rounded-md bg-[#25252b]/90 px-3 text-[13px] font-medium ring-1 ring-[#37373f] hover:bg-[#303037]"
              >
                {groupKeeps ? "Hide hands" : "Show hands"}
              </button>
            )}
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
              {CLASS_NAMES[cls]} weapons{groups.length ? ` · hands on ${keptCount} of ${groups.length}` : ""}
            </p>
            <span className="text-xs text-muted-foreground">Weapons that share animations go together</span>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-md px-3 py-2 ring-1 ring-[#2c2c33]">
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">All weapons</span>
              <span className="block text-xs text-muted-foreground">Sets every {CLASS_NAMES[cls]} weapon at once</span>
            </span>
            <HandsSwitch keep={groups.length > 0 && keptCount === groups.length} onChange={setAll} label={`Hands on all ${CLASS_NAMES[cls]} weapons`} />
          </div>
          <div className="grid grid-cols-1 gap-1 @2xl/main:grid-cols-2">
            {groups.map((g) => {
              const keep = keepsHands(classHands, g.id)
              return (
                <div
                  key={g.id}
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-md py-1.5 pr-2 pl-3 ring-1 transition-colors",
                    group?.id === g.id ? "bg-[#3a3a42] ring-[#46464e]" : "ring-[#2c2c33] hover:bg-white/5"
                  )}
                >
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setShownId(g.id)}>
                    <span className="block truncate text-[13px]">{groupName(g.weapons)}</span>
                    <span className="block text-xs text-muted-foreground capitalize">{g.weapons[0].slot}</span>
                  </button>
                  <HandsSwitch keep={keep} onChange={(v) => setGroup(g.id, v)} label={`Hands on ${groupName(g.weapons)}`} />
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
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => preset("none")}>
              No hands anywhere
            </Button>
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => preset("melee")} disabled={applying}>
              {applying ? "Applying…" : "Hands on melee only"}
            </Button>
            <Button variant="secondary" className="bg-[#29292f]" onClick={() => preset("all")}>
              Hands everywhere
            </Button>
          </div>
          <p className="text-xs/relaxed text-muted-foreground">
            A starting point for all nine classes; then flip weapons one by one. Hands everywhere is the game as it is, for
            hiding them on just a few.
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
            <label className="flex items-start gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={includeMoves}
                onChange={(event) => {
                  setIncludeMoves(event.target.checked)
                  setGenerated(null)
                }}
                className="mt-0.5 accent-(--mod)"
              />
              <span>
                Include my Viewmodel Editor positions
                <span className="mt-0.5 block text-xs/relaxed text-muted-foreground">
                  Both files replace the same animations and TF2 only loads one, so this file can carry both. Then take
                  your Viewmodel Editor .vpk out of tf/custom.
                </span>
              </span>
            </label>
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
                    CLASSES.filter((c) => hidesAny(settings[c] ?? UNTOUCHED, loaded[c] ?? null) || movesClass(carried?.[c])),
                    "modworks_nohands.vpk"
                  )}`}
            </span>
          </Button>
          <p className="text-xs/relaxed text-muted-foreground">
            {(() => {
              const hiding = CLASSES.filter((c) => hidesAny(settings[c] ?? UNTOUCHED, loaded[c] ?? null))
              return hiding.length
                ? `Hides hands on the ${hiding.map((c) => CLASS_NAMES[c]).join(", ")}. Put the file in tf/custom and restart TF2.`
                : "Every weapon keeps its hands. Hide them on something first."
            })()}
          </p>
          {generated && <p className="text-xs/relaxed text-foreground">{generated}</p>}
        </section>
      </div>
    </div>
  )
}

/** A hands on/off switch. */
function HandsSwitch({ keep, onChange, label }: { keep: boolean; onChange: (keep: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={keep}
      aria-label={label}
      onClick={() => onChange(!keep)}
      className="flex shrink-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-white/7"
    >
      <span className={cn("whitespace-nowrap", keep && "text-foreground")}>{keep ? "Hands" : "No hands"}</span>
      <span className={cn("relative h-4 w-7 rounded-full transition-colors", keep ? "bg-(--mod)" : "bg-[#3a3a42]")}>
        <span className={cn("absolute top-0.5 size-3 rounded-full bg-white transition-all", keep ? "left-3.5" : "left-0.5")} />
      </span>
    </button>
  )
}
