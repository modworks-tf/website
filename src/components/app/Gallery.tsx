import * as React from "react"
import { Compare, Img, Pair } from "@/components/app/Compare"
import { Slideshow } from "@/components/app/Slideshow"
import type { ResolvedShot } from "@/lib/shots"
import { cn } from "@/lib/utils"

/** One shot: a picture, a before-and-after slider, a pair, or a slideshow. */
function ShotView({ shot }: { shot: ResolvedShot }) {
  if (shot.type === "compare") return <Compare before={shot.before} after={shot.after} labels={shot.labels} alt={shot.alt} />
  if (shot.type === "pair") return <Pair left={shot.left} right={shot.right} labels={shot.labels} alt={shot.alt} />
  if (shot.type === "slideshow") return <Slideshow slides={shot.slides} alt={shot.alt} />
  // Small, sharp-edged pictures (a pixel font) stay at their own size, on black.
  return shot.pixel ? (
    <div className="grid place-items-center overflow-hidden rounded-lg bg-black p-4">
      <Img picture={shot.src} alt={shot.alt} sizes={`${shot.src.width}px`} className="h-auto max-w-full [image-rendering:pixelated]" />
    </div>
  ) : (
    <div className="grid place-items-center overflow-hidden rounded-lg bg-muted/40">
      {/* Full width but never past its own size, with its shape held while it loads. */}
      <Img picture={shot.src} alt={shot.alt} className="block h-auto w-full" style={{ maxWidth: shot.src.width }} />
    </div>
  )
}

/**
 * A mod's pictures on its page. With more than one, tabs along the top pick
 * which shows; the caption of the one showing sits underneath.
 */
export function Gallery({ shots, label = "Preview" }: { shots: ResolvedShot[]; label?: string }) {
  const [current, setCurrent] = React.useState(0)
  const id = React.useId()
  const shot = shots[current]
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      {shots.length > 1 && (
        <div role="tablist" aria-label={label} className="flex flex-wrap gap-1.5">
          {shots.map((item, i) => (
            <button
              key={item.title}
              type="button"
              role="tab"
              id={`${id}-tab-${i}`}
              aria-selected={i === current}
              aria-controls={`${id}-panel`}
              onClick={() => setCurrent(i)}
              className={cn(
                "h-8 rounded-md px-3 text-sm text-muted-foreground ring-1 ring-border transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-ring",
                "aria-selected:bg-[color-mix(in_oklch,var(--mod)_14%,transparent)] aria-selected:text-foreground aria-selected:ring-[color-mix(in_oklch,var(--mod)_40%,transparent)]"
              )}
            >
              {item.title}
            </button>
          ))}
        </div>
      )}
      <div id={`${id}-panel`} role={shots.length > 1 ? "tabpanel" : undefined} aria-labelledby={shots.length > 1 ? `${id}-tab-${current}` : undefined}>
        {/* Keyed, so a slider starts in the middle again when its tab comes back. */}
        <ShotView key={current} shot={shot} />
      </div>
      {shot.caption && <p className="text-sm text-muted-foreground">{shot.caption}</p>}
    </section>
  )
}
