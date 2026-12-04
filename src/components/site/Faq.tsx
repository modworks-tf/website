import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"

/**
 * Questions as a column of separate boxes, the way helium.computer lists
 * theirs above its footer. Hydrated (client:visible) so the boxes open.
 */
export function Faq({ items }: { items: { q: string; a: string }[] }) {
  return (
    <Accordion type="single" collapsible className="gap-2">
      {items.map((item, i) => (
        <AccordionItem key={i} value={`q${i}`} className="rounded-lg border bg-card px-4 not-last:border-b">
          <AccordionTrigger className="py-3.5 text-sm hover:no-underline">{item.q}</AccordionTrigger>
          <AccordionContent className="pb-4 text-sm/relaxed text-muted-foreground">{item.a}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )
}
