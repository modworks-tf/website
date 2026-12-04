import * as React from "react"
import { Button } from "@/components/ui/button"
import { DownloadSimpleIcon } from "@/components/ui/icons"
import { MissingFile } from "@/lib/source/game"
import { cn } from "@/lib/utils"
import { makeZip } from "@/lib/zip"
import { BACKUP, OVERRIDE_FOLDER, readme, scanFiles, scopeFiles, scopeHidden, type Hud, type HudScan } from "./scope/huds"

/**
 * The Scope Remover: reads the player's tf folder (nothing is uploaded),
 * finds the HUD TF2 uses, and hands back a zip to drop on the tf folder that
 * hides that HUD's sniper scope. Hydrated (client:load).
 */

type Status = { kind: "idle" } | { kind: "loading"; text: string } | { kind: "error"; text: string } | { kind: "ready" }

interface Found extends HudScan {
  hidden: boolean[]
}

const safeName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\.vpk$/, "")
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "hud"

const KIND_LABEL: Record<Hud["kind"], string> = {
  folder: "Folder in tf/custom",
  vpk: ".vpk in tf/custom",
  default: "Built into the game",
}

export function ScopeRemover() {
  const [status, setStatus] = React.useState<Status>({ kind: "idle" })
  const [found, setFound] = React.useState<Found | null>(null)
  const [picked, setPicked] = React.useState(0)
  const [error, setError] = React.useState<string | null>(null)
  const folderInput = React.useRef<HTMLInputElement>(null)
  // What the zip for the picked HUD holds, under tf/: worked out ahead so the page can list it.
  const [zipFiles, setZipFiles] = React.useState<string[] | null>(null)
  const current = found?.huds[picked]

  React.useEffect(() => {
    setZipFiles(null)
    if (!current) return
    let live = true
    scopeFiles(current)
      .then(({ entries }) => live && setZipFiles(entries.map((e) => `tf/${e.name}`)))
      .catch(() => live && setZipFiles([]))
    return () => {
      live = false
    }
  }, [current])

  async function open(files: File[]) {
    setStatus({ kind: "loading", text: "Looking for your HUD…" })
    setError(null)
    try {
      const scan = await scanFiles(files)
      if (!scan.huds.length) {
        setStatus({
          kind: "error",
          text: "There's no HUD in that folder. Pick the tf folder inside Team Fortress 2, which has the game's own HUD too.",
        })
        return
      }
      const hidden = await Promise.all(scan.huds.map((hud) => scopeHidden(hud).catch(() => false)))
      setFound({ ...scan, hidden })
      setPicked(0)
      setStatus({ kind: "ready" })
    } catch (err) {
      const text =
        err instanceof MissingFile
          ? `Couldn't find ${err.path}. Pick the tf folder inside Team Fortress 2.`
          : `Couldn't read that folder: ${(err as Error).message}`
      setStatus({ kind: "error", text })
    }
  }

  // In development, a way in for automated checks, which can't use a folder picker.
  React.useEffect(() => {
    if (import.meta.env.DEV) (window as any).__scopeRemoverOpen = open
  })

  async function download(hud: Hud) {
    setError(null)
    try {
      const { entries } = await scopeFiles(hud)
      entries.push({ name: "README.txt", data: readme(hud) })
      const url = URL.createObjectURL(makeZip(entries))
      const a = document.createElement("a")
      a.href = url
      a.download = `noscope_${hud.kind === "default" ? "default_hud" : safeName(hud.name)}.zip`
      // In the page while it's clicked: some browsers ignore a click on a link that isn't.
      a.style.display = "none"
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const picker = (
    <input
      ref={folderInput}
      type="file"
      className="hidden"
      {...({ webkitdirectory: "", directory: "" } as object)}
      onChange={(event) => {
        const files = [...(event.target.files ?? [])]
        event.target.value = ""
        if (files.length) open(files)
      }}
    />
  )

  if (!found) {
    return (
      <div className="flex flex-col items-start gap-4 rounded-lg bg-card p-6 ring-1 ring-border">
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="text-base font-semibold">Open your Team Fortress 2 folder</h2>
          <p className="text-sm/relaxed text-muted-foreground">
            The Scope Remover finds the HUD you play with, yours in tf/custom or the game's own, and makes a file that
            hides its sniper scope. Everything stays in this browser: nothing is uploaded.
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
        {picker}
        {status.kind === "loading" && <p className="text-sm text-muted-foreground">{status.text}</p>}
        {status.kind === "error" && <p className="text-sm text-[#f87171]">{status.text}</p>}
      </div>
    )
  }

  const hud = found.huds[picked]
  const label = "text-xs font-medium text-[#74747c]"
  const inPlace = hud.kind === "folder"
  const target = inPlace ? `tf/custom/${hud.name}/scripts/hudlayout.res` : `tf/custom/${OVERRIDE_FOLDER}/scripts/hudlayout.res`
  const files = zipFiles ?? [target]
  const backedUp = files.some((f) => f.endsWith(`/${BACKUP}`))

  return (
    <div className="grid grid-cols-1 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
        <div className="flex items-center justify-between">
          <p className={label}>HUDs found</p>
          <button
            type="button"
            className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            onClick={() => folderInput.current?.click()}
          >
            Choose another folder
          </button>
        </div>
        {picker}
        <ul className="flex flex-col gap-1.5">
          {found.huds.map((h, i) => (
            <li key={`${h.kind}:${h.name}`}>
              <button
                type="button"
                onClick={() => setPicked(i)}
                aria-pressed={picked === i}
                className={cn(
                  "flex w-full items-center gap-3 rounded-md bg-[#151518] px-3 py-2.5 text-left ring-1 transition-colors",
                  picked === i ? "ring-(--mod)" : "ring-[#323239] hover:bg-white/4"
                )}
              >
                <span className={cn("size-2 shrink-0 rounded-full", picked === i ? "bg-(--mod)" : "bg-[#3a3a42]")} aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{h.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {KIND_LABEL[h.kind]} · {found.hidden[i] ? "scope already hidden" : "scope shown"}
                  </span>
                </span>
                {i === 0 && <span className="shrink-0 bg-(--mod)/15 px-1.5 py-0.5 text-[11px] font-medium text-(--mod)">In use</span>}
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs/relaxed text-muted-foreground">
          TF2 reads tf/custom in alphabetical order and uses the first HUD it finds, so the top one is the one you see in
          game.
          {!found.hasGame && " Pick the whole tf folder to see the game's own HUD here too."}
        </p>
        {found.hasOverride && (
          <p className="text-xs/relaxed text-[#fbbf24]">
            tf/custom has a {OVERRIDE_FOLDER} folder from an earlier run, and TF2 reads it before any HUD. If you're removing
            the scope from a HUD folder now, delete {OVERRIDE_FOLDER} so the HUD's own layout is used.
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-lg bg-card p-4 ring-1 ring-border">
        <p className={label}>Remove the scope</p>
        <p className="text-sm font-medium">{hud.name}</p>
        {found.hidden[picked] && (
          <p className="text-xs/relaxed text-muted-foreground">
            This HUD hides the scope already. If you still see it in game, another HUD is probably in use; the download makes
            sure of it anyway.
          </p>
        )}
        <p className="text-xs/relaxed text-muted-foreground">
          {inPlace
            ? backedUp
              ? `The download replaces the HUD's hudlayout.res with a copy that hides HudScope and pins it off the screen, and adds ${BACKUP}: the file as it is now, to put back if you want the scope again.`
              : `The download replaces the HUD's hudlayout.res with a copy that hides HudScope and pins it off the screen. It has no backup: this HUD's file was changed by the Scope Remover before, so the ${BACKUP} from that time is the original.`
            : hud.kind === "vpk"
              ? `A .vpk can't be changed in place, so the download adds a ${OVERRIDE_FOLDER} folder with the HUD's hudlayout.res, HudScope hidden and pinned off the screen, which TF2 reads first.`
              : `The download adds a ${OVERRIDE_FOLDER} folder with the game's hudlayout.res, HudScope hidden and pinned off the screen, which TF2 reads first.`}
        </p>
        <code className="flex flex-col gap-1 rounded-md bg-[#151518] p-2 text-[11px] break-all ring-1 ring-[#323239]">
          {files.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </code>
        <Button
          className="h-9 bg-(--mod) text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"
          onClick={() => download(hud)}
        >
          <DownloadSimpleIcon />
          Download the zip
        </Button>
        {error && <p className="text-xs/relaxed text-[#f87171]">{error}</p>}
        <ol className="flex list-decimal flex-col gap-1 pl-4 text-xs/relaxed text-muted-foreground">
          <li>Open the zip and drag its custom folder onto your tf folder{inPlace && ", replacing the file when asked"}.</li>
          {inPlace ? (
            <li>
              In game, type <code>hud_reloadscheme</code> in the console. No restart needed; it works on every server, casual
              included.
            </li>
          ) : (
            <li>
              Restart TF2: it only finds new folders in tf/custom when it starts. After that it works on every server, casual
              included.
            </li>
          )}
        </ol>
      </section>
    </div>
  )
}
