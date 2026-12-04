import { buttonVariants } from "@/components/ui/button"
import { ArrowRightIcon, DownloadSimpleIcon, named } from "@/components/ui/icons"
import { ModBadge } from "@/components/app/ModIcon"
import type { Picture } from "@/lib/shots"
import { formatOf, pageOf, sourceOf, versionLabel, type Tf2Mod } from "@/data/tf2"
import { cn } from "@/lib/utils"

/**
 * The banner over the Mods grid: one mod or program wide, in its own
 * colour, with what it does, a download and a way to its page. At the right
 * sits its `preview` (a slideshow, passed in from the page so it can run in
 * the browser) or else its screenshot; with neither, its icon does, in rings
 * of its colour.
 */
export function FeaturedMod({ item, image, preview }: { item: Tf2Mod; image?: Picture; preview?: React.ReactNode }) {
  const Icon = named[item.icon]
  return (
    <section
      aria-label={`Featured: ${item.name}`}
      style={{ "--mod": item.color } as React.CSSProperties}
      className="featured relative isolate overflow-hidden rounded-xl bg-card ring-1 ring-[color-mix(in_srgb,var(--mod)_28%,var(--border))]"
    >
      {/* Its colour washing in from the left, and a faint grid under the right. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(70%_120%_at_0%_0%,color-mix(in_oklch,var(--mod)_11%,transparent),transparent_70%),radial-gradient(50%_90%_at_100%_100%,color-mix(in_oklch,var(--mod)_5%,transparent),transparent_70%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgb(255_255_255/4%)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255/4%)_1px,transparent_1px)] bg-size-[28px_28px] [mask-image:radial-gradient(60%_100%_at_85%_50%,black,transparent)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-(--mod) to-transparent opacity-30"
      />

      <div className="grid items-center gap-8 p-6 sm:p-8 @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex items-center gap-2 text-[11px] font-bold tracking-[0.08em] text-(--mod) uppercase">
            <span className="size-1.5 rounded-full bg-(--mod)" aria-hidden="true" />
            Featured {item.kind === "tool" ? "program" : "mod"}
          </div>

          <div className="flex items-center gap-4">
            <ModBadge name={item.icon} className="size-14" />
            <div className="min-w-0">
              <h2 className="text-3xl font-semibold tracking-tight">{item.name}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">
                by {item.creator} · {versionLabel(item.version)}
              </p>
            </div>
          </div>

          <div className="flex max-w-xl flex-col gap-2">
            <p className="text-base font-medium">{item.description}</p>
            <p className="line-clamp-3 text-sm/relaxed text-[#9a9a9f]">{item.about[0]}</p>
          </div>

          {item.highlights && (
            <ul className="flex flex-wrap gap-1.5" aria-label="What it does">
              {item.highlights.map((highlight) => (
                <li
                  key={highlight}
                  className="rounded-full bg-[color-mix(in_oklch,var(--mod)_10%,transparent)] px-2.5 py-1 text-xs text-[color-mix(in_srgb,var(--mod)_55%,#e0e0e0)] ring-1 ring-[color-mix(in_oklch,var(--mod)_22%,transparent)]"
                >
                  {highlight}
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {item.href && (
              <a
                href={item.href}
                download=""
                rel="noopener"
                className={cn(
                  buttonVariants({ size: "lg" }),
                  "bg-(--mod) px-4 text-black hover:bg-[color-mix(in_oklch,var(--mod)_80%,white)]"
                )}
              >
                <DownloadSimpleIcon />
                Download
                <span className="font-normal opacity-70">{versionLabel(item.version)}</span>
              </a>
            )}
            <a href={pageOf(item)} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "group/more px-4")}>
              Details & setup
              <ArrowRightIcon className="transition-transform duration-200 group-hover/more:translate-x-0.5" />
            </a>
            {item.href && (
              <span className="text-xs text-muted-foreground">
                {formatOf(item)} from {sourceOf(item.href)}
              </span>
            )}
          </div>
        </div>

        {preview ? (
          <div className="relative hidden @3xl/main:block">
            <div aria-hidden="true" className="absolute -inset-6 -z-10 rounded-full bg-(--mod) opacity-5 blur-3xl" />
            <div className="overflow-hidden rounded-lg shadow-2xl ring-1 ring-white/10">{preview}</div>
          </div>
        ) : image ? (
          <div className="relative hidden @3xl/main:block">
            <div
              aria-hidden="true"
              className="absolute -inset-6 -z-10 rounded-full bg-(--mod) opacity-5 blur-3xl"
            />
            <img
              src={image.src}
              srcSet={image.srcset}
              sizes="24rem"
              width={image.width}
              height={image.height}
              alt={`${item.name} in game`}
              className="aspect-video w-full rounded-lg bg-black object-contain p-3 shadow-2xl ring-1 ring-white/10"
            />
          </div>
        ) : (
          // Until there's a screenshot: the icon in rings of its colour.
          <div aria-hidden="true" className="relative hidden aspect-video place-items-center @3xl/main:grid">
            <div className="absolute size-56 rounded-full bg-(--mod) opacity-[0.04] blur-3xl" />
            <div className="featured-ring absolute size-64 rounded-full ring-1 ring-[color-mix(in_oklch,var(--mod)_14%,transparent)]" />
            <div className="featured-ring absolute size-48 rounded-full ring-1 ring-[color-mix(in_oklch,var(--mod)_22%,transparent)] [animation-delay:-2s]" />
            <div className="absolute size-32 rounded-full ring-1 ring-[color-mix(in_oklch,var(--mod)_32%,transparent)]" />
            <div className="relative grid size-20 place-items-center rounded-2xl bg-[color-mix(in_oklch,var(--mod)_16%,var(--card))] text-(--mod) ring-1 ring-[color-mix(in_oklch,var(--mod)_45%,transparent)]">
              <Icon className="size-9" />
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
