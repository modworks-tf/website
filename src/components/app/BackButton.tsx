import { ArrowLeftIcon } from "@/components/ui/icons"

/**
 * "← Back" at the top of a page, as at the top of a module's settings in
 * Cryptic: grey until the pointer is on it, then a faint white lift and white
 * words. It goes to the list the page belongs to.
 */
export function BackButton({ href }: { href: string }) {
  return (
    <a
      href={href}
      className="-mb-3 inline-flex h-7.5 w-fit items-center gap-2 rounded-[7px] px-2.5 text-[13px] font-medium text-muted-foreground transition-colors duration-150 hover:bg-white/7 hover:text-foreground"
    >
      <ArrowLeftIcon className="size-3.5" />
      Back
    </a>
  )
}
