import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

/**
 * Numbered steps in one card, one under the other: how to install something.
 * With `columns` they sit side by side once there's room, for a card that
 * runs the page's full width.
 */
export function Steps({
  id,
  title,
  description,
  steps,
  className,
  columns,
}: {
  id?: string
  title: string
  description?: string
  /** `html` is used instead of `text` when a step needs links. */
  steps: { title: string; text?: string; html?: string }[]
  className?: string
  columns?: boolean
}) {
  return (
    <Card id={id} className={`scroll-mt-6 gap-0 pb-0 ${className ?? ""}`}>
      <CardHeader className="border-b pb-4">
        <CardTitle className="text-base font-semibold">{title}</CardTitle>
        {description && <CardDescription className="text-sm">{description}</CardDescription>}
      </CardHeader>
      <ol
        className={
          columns
            ? "divide-y @3xl/main:grid @3xl/main:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] @3xl/main:divide-x @3xl/main:divide-y-0"
            : "divide-y"
        }
      >
        {steps.map((step, i) => (
          <li key={step.title} className="flex gap-4 p-4">
            <span className="w-5 shrink-0 pt-px text-xs tabular-nums text-[var(--mod,var(--brand))]">
              {String(i + 1).padStart(2, "0")}
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-medium">{step.title}</h3>
              {step.html ? (
                <p
                  className="mt-1 text-sm/relaxed text-muted-foreground [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:text-[var(--mod,var(--brand))]"
                  dangerouslySetInnerHTML={{ __html: step.html }}
                />
              ) : (
                <p className="mt-1 text-sm/relaxed text-muted-foreground">{step.text}</p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  )
}
