import { cn } from "@/lib/utils"
import { ArrowUpRightIcon, DownloadSimpleIcon, named, type IconName } from "@/components/ui/icons"
import type { Picture, Thumb } from "@/lib/shots"

/**
 * One picture filling the top of a card. A picture wider than the card's
 * 16:9 fills its height and runs past its sides, so the browser is told
 * that wider size; told only the card's width, it would pick a copy too
 * small and stretch it.
 */
function CardPicture({ picture, className, style }: { picture: Picture; className?: string; style?: React.CSSProperties }) {
  const wider = Math.max(1, picture.width / picture.height / (16 / 9))
  return (
    <img
      src={picture.src}
      srcSet={picture.srcset}
      sizes={`(min-width: 768px) ${Math.ceil(26 * wider)}rem, ${Math.ceil(100 * wider)}vw`}
      width={picture.width}
      height={picture.height}
      alt=""
      loading="lazy"
      decoding="async"
      style={style}
      className={cn("size-full object-cover", className)}
    />
  )
}

/**
 * A card like a module in Cryptic's menu: its icon in a square of its own
 * colour, the name, something small at the right, and two lines of
 * description under them. Its colour tints the top-right corner faintly,
 * and under the pointer the outline takes it and the card lifts a little. A
 * link off the site shows an arrow at the right, and a download shows a
 * download arrow, unless it's given something else.
 *
 * `meta` is a line along the foot (who made it, what it is), and `action` a
 * button at the foot's right that shows under the pointer: a download
 * straight from the card. `thumb` puts a screenshot across the top, or a
 * before and after split down the middle, as the slider on its page starts.
 *
 * It's a link with `href`, a button with `as="button"` (so a dialog can open
 * from it), and otherwise just a card. With an `action` the card holds two
 * links, so the name is the link and stretches over the whole card while the
 * action sits above it.
 */
export function ModuleCard({
  title,
  description,
  color,
  icon,
  aside,
  href,
  external,
  download,
  as,
  meta,
  action,
  thumb,
  imageSlot,
  className,
  ...rest
}: {
  title: string
  description: string
  color: string
  icon: IconName
  aside?: React.ReactNode
  href?: string
  external?: boolean
  /** Downloads the file at `href` instead of opening it. */
  download?: boolean
  as?: "button"
  meta?: React.ReactNode
  action?: { href: string; label: string }
  thumb?: Thumb
  /** Keeps the picture's space with its icon in it when there's no `thumb`, so a grid where some have one stays even. */
  imageSlot?: boolean
} & React.HTMLAttributes<HTMLElement> & { ref?: React.Ref<HTMLElement> }) {
  const Icon = named[icon]
  const link = href ? { href, ...(external && { target: "_blank", rel: "noopener" }), ...(download && { download: "" }) } : {}
  // With an action the card can't be one link (links don't nest), so the name is.
  const split = Boolean(action && href)
  const Tag = (split ? "div" : href ? "a" : as ?? "div") as React.ElementType
  const interactive = Boolean(href || as)
  const corner =
    aside ?? (download ? <DownloadSimpleIcon className="size-3" /> : external && <ArrowUpRightIcon className="size-3" />)
  return (
    <Tag
      {...(!split && link)}
      {...(as === "button" && { type: "button" })}
      {...rest}
      style={{ "--mod": color, ...rest.style } as React.CSSProperties}
      className={cn(
        "group/module relative isolate flex h-full min-h-24 w-full flex-col overflow-hidden rounded-lg bg-card text-left ring-1 ring-border outline-none",
        "transition-[box-shadow,background-color,translate] duration-200 ease-out",
        "hover:bg-[#222227] hover:ring-[color-mix(in_srgb,var(--mod)_60%,var(--border))] motion-safe:hover:-translate-y-0.5",
        interactive && "cursor-pointer focus-visible:ring-(--mod) has-[[data-primary]:focus-visible]:ring-(--mod)",
        className
      )}
    >
      {/* Its colour, faint from the corner; it stays put under the pointer. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(110%_90%_at_100%_0%,color-mix(in_oklch,var(--mod)_5%,transparent),transparent_60%)]"
      />

      {thumb && (
        <span className="relative block aspect-video overflow-hidden border-b border-border bg-black">
          <span className="block size-full transition-transform duration-300 ease-out motion-safe:group-hover/module:scale-[1.03]">
            {"image" in thumb ? (
              thumb.fit === "contain" ? (
                // A program's window, whole, on a faint wash of the card's colour.
                <span className="flex size-full items-center justify-center bg-[radial-gradient(80%_100%_at_50%_30%,color-mix(in_oklch,var(--mod)_14%,#141417),#0e0e10)] p-3">
                  <CardPicture picture={thumb.image} className="size-auto max-h-full max-w-full rounded-[3px] object-contain shadow-lg ring-1 ring-white/10" />
                </span>
              ) : (
                <CardPicture picture={thumb.image} />
              )
            ) : (
              <>
                <CardPicture picture={thumb.compare.after} />
                <CardPicture
                  picture={thumb.compare.before}
                  className="absolute inset-0"
                  style={{ clipPath: "inset(0 50% 0 0)" }}
                />
              </>
            )}
          </span>
          {"compare" in thumb && (
            // The line down the middle, as the slider on its page starts.
            <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white/90 shadow-[0_0_0_1px_rgb(0_0_0/25%)]">
              <span className="absolute top-1/2 left-1/2 size-3 -translate-1/2 rounded-full bg-white shadow" />
            </span>
          )}
        </span>
      )}

      {!thumb && imageSlot && (
        <span
          aria-hidden="true"
          className="relative grid aspect-video place-items-center overflow-hidden border-b border-border bg-[radial-gradient(70%_90%_at_50%_40%,color-mix(in_oklch,var(--mod)_14%,transparent),transparent_75%)]"
        >
          <span className="absolute inset-0 bg-[radial-gradient(rgb(255_255_255/5%)_1px,transparent_1px)] bg-size-[16px_16px]" />
          <Icon className="relative size-10 text-[color-mix(in_oklch,var(--mod)_55%,transparent)] transition-transform duration-300 ease-out motion-safe:group-hover/module:scale-110" />
        </span>
      )}

      <span className="flex flex-1 flex-col gap-2.5 px-4 pt-3.5 pb-4">
        <span className="flex items-center gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-[color-mix(in_oklch,var(--mod)_13%,transparent)] text-[color-mix(in_srgb,var(--mod)_80%,#d4d4d4)] ring-1 ring-[color-mix(in_oklch,var(--mod)_26%,transparent)] transition-colors duration-200 group-hover/module:bg-[color-mix(in_oklch,var(--mod)_22%,transparent)] group-hover/module:text-(--mod)">
            <Icon className="size-4" />
          </span>
          {split ? (
            <a
              {...link}
              data-primary
              className="min-w-0 flex-1 truncate text-[15px] font-medium outline-none after:absolute after:inset-0 after:content-['']"
            >
              {title}
            </a>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{title}</span>
          )}
          {corner && <span className="flex shrink-0 items-center text-xs text-muted-foreground">{corner}</span>}
        </span>
        <span className="line-clamp-2 text-[13px]/snug text-[#9a9a9f]">{description}</span>

        {(meta || action) && (
          <span className="mt-auto flex min-h-7 items-center justify-between gap-3 pt-1">
            <span className="min-w-0 truncate text-xs text-muted-foreground">{meta}</span>
            {action && (
              <a
                href={action.href}
                download=""
                rel="noopener"
                aria-label={`${action.label} ${title}`}
                className={cn(
                  "relative z-10 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium outline-none",
                  "bg-[color-mix(in_oklch,var(--mod)_16%,transparent)] text-(--mod) transition-[opacity,translate,background-color,color] duration-200 ease-out hover:bg-(--mod) hover:text-black focus-visible:ring-2 focus-visible:ring-(--mod)",
                  // Waits for the pointer, but is always there to a keyboard and on a touch screen.
                  "opacity-0 group-focus-within/module:opacity-100 group-hover/module:opacity-100 [@media(hover:none)]:opacity-100",
                  "motion-safe:translate-y-1 motion-safe:group-focus-within/module:translate-y-0 motion-safe:group-hover/module:translate-y-0 [@media(hover:none)]:translate-y-0"
                )}
              >
                <DownloadSimpleIcon className="size-3" />
                {action.label}
              </a>
            )}
          </span>
        )}
      </span>
    </Tag>
  )
}

/** Cards in as many columns as fit, one on a phone. They rise in one after another (global.css). */
export function ModuleGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <ul
      className={cn(
        "module-grid grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3.5",
        className
      )}
    >
      {children}
    </ul>
  )
}

/** A heading with a hairline running from it to the right edge, as over Cryptic's categories. */
export function GridHeading({ title, aside }: { title: string; aside?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3.5">
      <h2 className="text-lg font-medium">{title}</h2>
      <span className="h-px flex-1 bg-linear-to-r from-[#3a3a42] to-transparent" aria-hidden="true" />
      {aside && <span className="shrink-0 text-xs text-muted-foreground">{aside}</span>}
    </div>
  )
}
