import { ModuleCard, ModuleGrid } from "@/components/app/ModuleCard"
import type { Thumb } from "@/lib/shots"
import { pageOf, versionLabel, type Tf2Mod } from "@/data/tf2"

/**
 * The TF2 mods as Cryptic-style module cards, each opening its own page, with
 * who made it along the foot and a download straight from the card.
 */
export function ModGrid({ items, thumbs = {} }: { items: Tf2Mod[]; thumbs?: Record<string, Thumb> }) {
  // Once any card has a screenshot, the rest keep its space so the rows stay even.
  const pictures = items.some((item) => thumbs[item.slug])
  return (
    <ModuleGrid>
      {items.map((item) => (
        <li key={item.slug}>
          <ModuleCard
            href={pageOf(item)}
            title={item.name}
            description={item.description}
            color={item.color}
            icon={item.icon}
            thumb={thumbs[item.slug]}
            imageSlot={pictures}
            aside={item.kind === "snippet" ? "Snippet" : versionLabel(item.version)}
            meta={
              <>
                by <span className="text-foreground/80">{item.creator}</span> · {item.category}
              </>
            }
            // One with a choice of files has no single one to fetch from here: its card opens its page.
            action={item.href && !item.choice ? { href: item.href, label: "Download" } : undefined}
          />
        </li>
      ))}
    </ModuleGrid>
  )
}
