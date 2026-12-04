import {
  ArrowLeftIcon,
  CubeIcon,
  DiscordLogoIcon,
  QuestionIcon,
  WrenchIcon,
  named,
} from "@/components/ui/icons"

export type AppSection = "overview" | "mods" | "tools" | "support" | "discord" | "minecraft" | "contact"

/** The groups of entries; the first has no heading, as it's the whole site's. */
const groups: { label?: string; items: { id: AppSection; label: string; href: string; icon: React.ComponentType }[] }[] = [
  {
    items: [{ id: "overview", label: "Overview", href: "/app", icon: named.chart }],
  },
  {
    label: "Team Fortress 2",
    items: [
      { id: "mods", label: "Modifications", href: "/app/mods", icon: named.wand },
      { id: "tools", label: "Tools", href: "/app/tools", icon: WrenchIcon },
      { id: "support", label: "Support", href: "/app/support", icon: QuestionIcon },
    ],
  },
  {
    label: "Other",
    items: [
      { id: "discord", label: "Discord", href: "/app/discord", icon: DiscordLogoIcon },
      { id: "minecraft", label: "Minecraft", href: "/app/minecraft", icon: CubeIcon },
    ],
  },
]

/**
 * An entry, after Cryptic's (MenuScreen.drawNavButton): 40px tall with 7px
 * corners, lightening under the pointer, its text brightening while chosen.
 * The chosen entry's background isn't its own: it's one highlight behind
 * all of them that slides from the old entry to the new one (App.astro).
 */
const item =
  "group/nav relative z-10 flex h-10 items-center gap-2.5 rounded-[7px] px-3 text-sm text-sidebar-foreground outline-none transition-[background-color,color] duration-200 ease-out hover:bg-[#1c1c20] hover:text-sidebar-accent-foreground focus-visible:ring-1 focus-visible:ring-sidebar-ring aria-[current=page]:font-medium aria-[current=page]:text-sidebar-accent-foreground aria-[current=page]:hover:bg-transparent [&_svg]:size-[18px] [&_svg]:shrink-0"

/** Small grey caps over a group of entries, as Cryptic's MAIN and CONFIGURATION. */
const groupLabel = "px-3 pb-2 text-[11px] font-bold tracking-[0.08em] text-[#74747c] uppercase"

/**
 * The dashboard's left column, after Cryptic's menu: the mark and the name
 * centred at the top, the sections in groups, and a way back to the landing
 * page at the foot. Plain HTML; App.astro's script moves the highlight to
 * the chosen entry after a page change and slides the panel in on a phone.
 */
export function AppSidebar({ section }: { section?: AppSection }) {
  return (
    <aside
      id="app-sidebar"
      aria-label="Sections"
      className="app-sidebar fixed inset-y-0 left-0 z-50 flex flex-col bg-sidebar text-sidebar-foreground"
    >
      <a
        href="/app"
        className="flex h-20 shrink-0 items-center justify-center gap-2.5 text-[22px] font-black tracking-[-0.03em] text-[#f0f0f0] outline-none focus-visible:underline"
      >
        <svg viewBox="0 0 523 491" fill="currentColor" className="size-7" aria-hidden="true">
          <path d="M0 0L225 169L162 219L94 169L94 221L161 272L523 0L523 98L227 320L262 347L523 150L523 491L428 421L428 310L262 435L94 310L94 421L0 491Z" />
        </svg>
        modworks
      </a>

      <nav className="relative flex flex-1 flex-col gap-6 overflow-y-auto px-3.5 pt-2">
        {/* The chosen entry's background, placed and slid by App.astro; hidden until it's placed. */}
        <span
          data-nav-highlight
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-3.5 left-3.5 h-10 rounded-[7px] bg-sidebar-accent opacity-0"
        />
        {groups.map((group, i) => (
          <div key={i}>
            {group.label && <p className={groupLabel}>{group.label}</p>}
            <ul className="flex flex-col gap-1">
              {group.items.map(({ id, label, href, icon: Icon }) => (
                <li key={id}>
                  <a href={href} data-nav={id} aria-current={section === id ? "page" : undefined} className={item}>
                    <Icon />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="px-3.5 pt-3 pb-4">
        <p className={groupLabel}>Options</p>
        <a href="/" className={item}>
          <ArrowLeftIcon />
          Return
        </a>
      </div>
    </aside>
  )
}
