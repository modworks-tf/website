import { MagnifyingGlassIcon, SidebarSimpleIcon, named, type IconName } from "@/components/ui/icons"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { mods, pageOf, faq } from "@/data/tf2"
import { tools } from "@/data/tools"
import { tools as discordTools } from "@/data/discord"
import { CRYPTIC_COLOR } from "@/data/cryptic"

interface Result {
  title: string
  description: string
  href: string
  color: string
  icon: IconName
  external?: boolean
  /** More words it answers to than its title and description. */
  keywords?: string
}

/** Everything the search box finds, in groups, in the order they list in. */
const groups: { label: string; items: Result[] }[] = [
  {
    label: "Modifications",
    items: mods.map((mod) => ({
      title: mod.name,
      description: mod.description,
      href: pageOf(mod),
      color: mod.color,
      icon: mod.icon,
      keywords: `${mod.creator} ${mod.category} ${mod.kind} ${(mod.highlights ?? []).join(" ")}`,
    })),
  },
  {
    label: "Tools",
    items: tools.map((tool) => ({ title: tool.name, description: tool.description, href: tool.href, color: tool.color, icon: tool.icon })),
  },
  {
    label: "Discord & Minecraft",
    items: [
      ...discordTools.map((tool) => ({
        title: tool.name,
        description: tool.description,
        // The Custom CSS card opens a dialog on the Discord page, so it leads there.
        href: tool.href ?? "/app/discord",
        external: tool.href?.startsWith("http"),
        color: tool.color,
        icon: tool.icon,
        keywords: `discord ${tool.section}`,
      })),
      {
        title: "Cryptic",
        description: "Dungeons, Floor 7, the Hollows and more: one Fabric mod for Hypixel SkyBlock.",
        href: "/app/minecraft/cryptic",
        color: CRYPTIC_COLOR,
        icon: "cube",
        keywords: "minecraft skyblock hypixel fabric",
      },
    ],
  },
  {
    label: "Help",
    items: [
      ...faq.map((entry) => ({
        title: entry.q,
        description: entry.a,
        href: "/app/support",
        color: "#94a3b8",
        icon: "question" as IconName,
      })),
      {
        title: "Contact",
        description: "Email or the Discord server, for anything else.",
        href: "/app/contact",
        color: "#818cf8",
        icon: "mail",
        keywords: "email discord help support",
      },
    ],
  },
]

/**
 * The search box's dialog: a field over every mod, tool and answer, each a
 * link drawn here so the script in App.astro only has to hide the ones that
 * don't match and move the highlight.
 */
function SearchDialog() {
  let n = 0
  return (
    <dialog
      id="app-search"
      aria-label="Search"
      className="search-dialog m-auto mt-[12vh] w-[min(38rem,calc(100vw-2rem))] max-w-none overflow-hidden rounded-xl bg-popover p-0 text-foreground shadow-2xl ring-1 ring-[#3a3a42] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-center gap-3 border-b px-4">
        <MagnifyingGlassIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          data-search-input
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-controls="app-search-list"
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder="Search mods, tools and answers…"
          className="h-13 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground sm:inline">Esc</kbd>
      </div>

      <div id="app-search-list" role="listbox" aria-label="Results" className="max-h-[min(26rem,60vh)] overflow-y-auto p-2">
        {groups.map((group) => (
          <div key={group.label} data-search-group role="group" aria-label={group.label} className="pb-1">
            <p className="px-2.5 pt-2 pb-1.5 text-[11px] font-bold tracking-[0.08em] text-[#74747c] uppercase">
              {group.label}
            </p>
            {group.items.map((item) => {
              const Icon = named[item.icon]
              const id = `search-${n++}`
              return (
                <a
                  key={id}
                  id={id}
                  href={item.href}
                  role="option"
                  aria-selected="false"
                  tabIndex={-1}
                  {...(item.external && { target: "_blank", rel: "noopener" })}
                  data-search-item={`${item.title} ${item.description} ${item.keywords ?? ""}`.toLowerCase()}
                  data-search-title={item.title.toLowerCase()}
                  style={{ "--mod": item.color } as React.CSSProperties}
                  className="group/opt flex items-center gap-3 rounded-md px-2.5 py-2 outline-none aria-selected:bg-white/[0.07] aria-selected:ring-1 aria-selected:ring-white/[0.06]"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-md bg-[color-mix(in_oklch,var(--mod)_14%,transparent)] text-(--mod) ring-1 ring-[color-mix(in_oklch,var(--mod)_26%,transparent)]">
                    <Icon className="size-3.5" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{item.title}</span>
                    <span className="truncate text-xs text-muted-foreground">{item.description}</span>
                  </span>
                  <span className="hidden shrink-0 text-xs text-muted-foreground group-aria-selected/opt:inline" aria-hidden="true">
                    ↵
                  </span>
                </a>
              )
            })}
          </div>
        ))}
        <p data-search-empty hidden className="px-3 py-10 text-center text-sm text-muted-foreground">
          Nothing matches “<span data-search-query className="text-foreground" />”.
        </p>
      </div>

      <div className="hidden items-center gap-4 border-t px-4 py-2.5 text-[11px] text-muted-foreground sm:flex">
        <span>
          <kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> to move
        </span>
        <span>
          <kbd className="font-sans">↵</kbd> to open
        </span>
      </div>
    </dialog>
  )
}

/**
 * The bar along the top of the dashboard: the section, then the page in it,
 * as "Mods" on a list and "Mods | lilith" inside one. The section links back
 * to its list. At the right, the search box (Ctrl K, or /). On a phone the
 * sidebar is hidden, so a button to open it comes first.
 */
export function TopBar({ title, titleHref, page }: { title: string; titleHref: string; page?: string }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur sm:px-6">
      <button
        type="button"
        data-sidebar-toggle
        aria-controls="app-sidebar"
        aria-label="Open the sidebar"
        className={buttonVariants({ variant: "ghost", size: "icon-sm", className: "-ml-1.5 text-muted-foreground md:hidden" })}
      >
        <SidebarSimpleIcon />
      </button>
      <span className="h-4 w-px bg-border md:hidden" aria-hidden="true" />
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-3.5 text-[15px]">
        <a href={titleHref} aria-current={page ? undefined : "page"} className="shrink-0 font-semibold transition-colors hover:text-white">
          {title}
        </a>
        {page && (
          <>
            <span className="h-[18px] w-px shrink-0 bg-[#46464e]" aria-hidden="true" />
            <span aria-current="page" className="min-w-0 truncate text-sm text-muted-foreground">
              {page}
            </span>
          </>
        )}
      </nav>

      <button
        type="button"
        data-search-open
        aria-haspopup="dialog"
        aria-controls="app-search"
        className={cn(
          "group/search flex h-9 shrink-0 items-center gap-2.5 rounded-lg bg-card px-3 text-sm text-muted-foreground ring-1 ring-border transition-[box-shadow,color,background-color] duration-150 outline-none hover:bg-accent hover:text-foreground hover:ring-[#3a3a42] focus-visible:ring-ring",
          "max-sm:w-9 max-sm:justify-center max-sm:px-0 sm:w-56 lg:w-72"
        )}
      >
        <MagnifyingGlassIcon className="size-3.5 shrink-0" />
        <span className="flex-1 text-left max-sm:sr-only">Search…</span>
        <kbd data-search-shortcut className="hidden rounded border border-[#3a3a42] bg-muted px-1.5 py-px font-sans text-[11px] sm:inline">
          Ctrl K
        </kbd>
      </button>
      <SearchDialog />
    </header>
  )
}
