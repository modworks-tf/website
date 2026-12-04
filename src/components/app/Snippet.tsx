import * as React from "react"
import { CheckIcon, CopyIcon } from "@/components/ui/icons"
import { Button } from "@/components/ui/button"

/**
 * Console commands to paste into a config, with a copy button. Hydrated
 * (client:visible), since copying runs in the browser.
 */
export function Snippet({ code }: { code: string }) {
  const [label, setLabel] = React.useState("Copy")
  const el = React.useRef<HTMLElement>(null)

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setLabel("Copied")
    } catch {
      // No clipboard access: select it so it can be copied by hand.
      if (el.current) getSelection()?.selectAllChildren(el.current)
      setLabel("Press Ctrl+C")
    }
    setTimeout(() => setLabel("Copy"), 1600)
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#323239] bg-[#151518] p-3 sm:flex-nowrap">
      <code ref={el} className="min-w-0 flex-1 text-xs break-all">
        {code}
      </code>
      <Button
        variant="secondary"
        size="sm"
        onClick={copy}
        className="shrink-0 bg-[#3a3a42] text-foreground hover:bg-white hover:text-black"
      >
        {label === "Copied" ? <CheckIcon /> : <CopyIcon />}
        {label}
      </Button>
    </div>
  )
}
