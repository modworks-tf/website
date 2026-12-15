import { DownloadSimpleIcon } from "@/components/ui/icons"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { buttonVariants } from "@/components/ui/button"

export interface ReleaseNote {
  version: string
  title: string
  date: string
  html: string
  jarUrl: string | null
  jarName: string | null
}

/** Cryptic's latest releases, the newest open. Hydrated so the rest open too. */
export function ReleaseNotes({ releases }: { releases: ReleaseNote[] }) {
  return (
    <Accordion type="multiple" defaultValue={releases[0] ? [releases[0].version] : []} className="gap-2">
      {releases.map((release) => (
        <AccordionItem key={release.version} value={release.version} className="rounded-lg border bg-card px-4 not-last:border-b">
          <AccordionTrigger className="items-center gap-3 py-3.5 text-sm hover:no-underline">
            <span className="flex min-w-0 flex-1 items-baseline gap-3">
              <span className="text-[var(--mod,var(--brand))]">v{release.version}</span>
              {release.title && <span className="truncate font-normal">{release.title}</span>}
              <span className="ml-auto hidden shrink-0 text-xs font-normal text-muted-foreground sm:inline">
                {release.date}
              </span>
            </span>
          </AccordionTrigger>
          <AccordionContent className="pb-4">
            <div className="prose-notes" dangerouslySetInnerHTML={{ __html: release.html }} />
            {release.jarUrl && (
              <a href={release.jarUrl} className={buttonVariants({ variant: "outline", size: "sm", className: "mt-3" })}>
                <DownloadSimpleIcon />
                {release.jarName}
              </a>
            )}
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )
}
