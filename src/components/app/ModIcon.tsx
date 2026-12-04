import { named, type IconName, type IconProps } from "@/components/ui/icons"

/** An icon by the name its data gives. */
export function ModIcon({ name, ...props }: { name: IconName } & IconProps) {
  const Icon = named[name]
  return <Icon {...props} />
}

/**
 * The icon in a square tinted with the mod's colour (from --mod, which the
 * card or page sets).
 */
export function ModBadge({ name, className = "size-10" }: { name: IconName; className?: string }) {
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-md border border-[color-mix(in_oklch,var(--mod)_35%,transparent)] bg-[color-mix(in_oklch,var(--mod)_12%,transparent)] text-(--mod) ${className}`}
    >
      <ModIcon name={name} className="size-1/2" />
    </span>
  )
}
