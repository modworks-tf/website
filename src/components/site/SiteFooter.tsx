import { DISCORD } from "@/data/contact"
import { Email } from "./Email"

/** `external` ones open in a new tab. */
const columns: { title: string; links: { label: string; href: string; external?: boolean }[] }[] = [
  {
    title: "TF2",
    links: [
      { label: "Modifications", href: "/app/mods" },
      { label: "Tools", href: "/app/tools" },
      { label: "Support", href: "/app/support" },
    ],
  },
  {
    title: "Other",
    links: [
      { label: "Discord", href: "/app/discord" },
      { label: "Minecraft", href: "/app/minecraft" },
      { label: "Contact", href: "/app/contact" },
    ],
  },
  {
    title: "Community",
    links: [
      { label: "Discord", href: DISCORD, external: true },
      { label: "GitHub", href: "https://github.com/WhyiMicro", external: true },
      { label: "Steam", href: "https://steamcommunity.com/profiles/76561198344765754", external: true },
    ],
  },
]

/**
 * A small seeded random, so the bars come out the same on every build and
 * the page doesn't change between deploys for no reason.
 */
function random(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return (seed - 1) / 2147483646
  }
}

/**
 * Columns of light rising from the bottom edge, after helium.computer's
 * footer: bars of uneven width, each a grey gradient that
 * starts at its own height and breathes at its own pace.
 */
export function Bars() {
  const next = random(26)
  const bars = Array.from({ length: 34 }, () => {
    const low = 0.25 + next() * 0.35
    return {
      grow: 1 + Math.round(next() * 3),
      top: 10 + next() * 45,
      low,
      high: Math.min(1, low + 0.2 + next() * 0.35),
      speed: 5 + next() * 6,
      delay: -next() * 10,
    }
  })
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 flex [mask-image:linear-gradient(to_bottom,transparent,black_35%)]"
    >
      {bars.map((bar, i) => (
        <div
          key={i}
          className="footer-bar h-full"
          style={
            {
              flexGrow: bar.grow,
              background: `linear-gradient(to bottom, transparent ${bar.top}%, color-mix(in oklch, var(--muted-foreground) 14%, transparent) ${bar.top + 25}%, color-mix(in oklch, var(--muted-foreground) 30%, transparent) 100%)`,
              "--bar-low": bar.low,
              "--bar-high": bar.high,
              "--bar-speed": `${bar.speed.toFixed(1)}s`,
              "--bar-delay": `${bar.delay.toFixed(1)}s`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  )
}

export function SiteFooter() {
  return (
    <footer className="relative mt-10 overflow-hidden">
      <Bars />
      <div className="relative mx-auto max-w-3xl px-6 pt-24 pb-8">
        <div className="grid grid-cols-3 gap-6 sm:mx-auto sm:max-w-lg">
          {columns.map((column) => (
            <div key={column.title}>
              <h2 className="text-xs font-semibold text-foreground">{column.title}</h2>
              <ul className="mt-3 space-y-2">
                {column.links.map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      target={link.external ? "_blank" : undefined}
                      rel={link.external ? "noopener" : undefined}
                      className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
                {column.title === "Community" && (
                  <li>
                    <Email
                      label="Email"
                      className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                    />
                  </li>
                )}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <span>
            made by iMicro · © {new Date().getFullYear()} modworks.tf
          </span>
        </div>
      </div>
    </footer>
  )
}
