import { cn } from "@/lib/utils"
import { CLASSES, type TfClass } from "@/lib/source/tf-items"
import type { Session } from "./session"

/**
 * What the Viewmodel Editor, No Hands and the Viewmodel Hider share about
 * the player's tf/custom folder: the switch between building on its mods
 * and the game's own files, where each class's animations come from, and
 * what to say about a file named to load before another mod's.
 */

export const CLASS_NAMES: Record<TfClass, string> = {
  scout: "Scout",
  soldier: "Soldier",
  pyro: "Pyro",
  demoman: "Demoman",
  heavy: "Heavy",
  engineer: "Engineer",
  medic: "Medic",
  sniper: "Sniper",
  spy: "Spy",
}

/** "a", "a and b", "a, b and c". */
export const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`)

/**
 * After a file is made: which mods in tf/custom it's named to load before,
 * and what that means for their animations. Empty when none are in the way.
 */
export function rivalNote(session: Session, classes: TfClass[], useCustom: boolean) {
  const rivals = session.animationMods(classes).map((mod) => mod.name)
  if (!rivals.length) return ""
  const many = rivals.length > 1
  let note = ` It's named to load before ${list(rivals)}, which ${many ? "change" : "changes"} the same animations, so leave ${many ? "them" : "it"} in.`
  if (!useCustom) return `${note} Your file uses the game's own animations in their place.`
  const names = (of: TfClass[]) => list(of.map((c) => CLASS_NAMES[c]))
  const built = classes.filter((c) => session.animationsFrom(c))
  const split = classes.filter((c) => session.splitFrom(c))
  if (built.length) note += ` Your file already has their animations${split.length ? ` for the ${names(built)}` : ""}, with your changes on top.`
  if (split.length) {
    const mods = [...new Set(split.map((c) => session.splitFrom(c)!.name))]
    note += ` ${list(mods)}'s ${names(split)} animations are split across several files, which can't be built on yet, so your file has the game's own in their place.`
  }
  return note
}

/** The tf/custom panel: nothing when the folder has no mods. */
export function CustomFolder({
  session,
  cls,
  useCustom,
  onChange,
}: {
  session: Session
  cls: TfClass
  useCustom: boolean
  onChange: (on: boolean) => void
}) {
  if (!session.game.custom.length) return null
  const fromMods = CLASSES.flatMap((c) => {
    const mod = useCustom ? session.animationsFrom(c) : null
    return mod ? [{ cls: c, mod }] : []
  })
  const own = fromMods.find((a) => a.cls === cls)?.mod ?? null
  const split = useCustom ? session.splitFrom(cls) : null
  const others = [...Map.groupBy(fromMods.filter((a) => a.cls !== cls), (a) => a.mod.name)]
  const segment = (active: boolean) =>
    cn(
      "h-8 flex-1 rounded-[5px] px-2 text-[13px] font-medium transition-colors",
      active ? "bg-[#3a3a42] text-foreground" : "text-muted-foreground hover:bg-white/7 hover:text-foreground"
    )
  return (
    <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
      <p className="text-xs font-medium text-[#74747c]">Your tf/custom folder</p>
      <div className="flex gap-1 rounded-lg bg-[#151518] p-1 ring-1 ring-[#323239]">
        <button type="button" className={segment(useCustom)} onClick={() => onChange(true)} aria-pressed={useCustom}>
          Build on your mods
        </button>
        <button type="button" className={segment(!useCustom)} onClick={() => onChange(false)} aria-pressed={!useCustom}>
          Game's own files
        </button>
      </div>
      <p className="text-xs/relaxed text-muted-foreground">
        {!useCustom
          ? "The preview and the file use the game's own animations, weapons and textures, as if tf/custom were empty."
          : own
            ? `The ${CLASS_NAMES[cls]}'s animations come from ${own.name}: your changes go on top of them, and the file you make keeps them.`
            : split
              ? `The ${CLASS_NAMES[cls]}'s animations in ${split.name} are split across several files, which can't be built on yet, so this uses the game's own. A file with the ${CLASS_NAMES[cls]} in it replaces ${split.name}'s ${CLASS_NAMES[cls]} animations.`
            : `None of your mods change the ${CLASS_NAMES[cls]}'s animations, so this builds on the game's own. Weapons and textures from your mods show in the preview.`}
      </p>
      {others.length > 0 && (
        <p className="text-xs/relaxed text-muted-foreground">
          {others.map(([name, of]) => `The ${list(of.map((a) => CLASS_NAMES[a.cls]))}'s come from ${name}.`).join(" ")}
        </p>
      )}
      <p className="text-xs/relaxed text-muted-foreground">
        Files from the Viewmodel Editor, No Hands and the Viewmodel Hider aren't built on: each tool can carry the others' settings instead.
      </p>
    </section>
  )
}
