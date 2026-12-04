import * as React from "react"
import { CheckIcon, CodeIcon, CopyIcon } from "@/components/ui/icons"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { ModuleCard } from "@/components/app/ModuleCard"
import type { ToolLink } from "@/data/types"

/**
 * The Custom CSS card. Clicking it opens a dialog with the snippet and a copy
 * button. Hydrated (client:visible), since the dialog runs in the browser.
 */
export function CssSnippetCard({ item, snippet }: { item: ToolLink; snippet: string }) {
  const [label, setLabel] = React.useState("Copy")
  const code = React.useRef<HTMLElement>(null)

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet)
      setLabel("Copied")
    } catch {
      // No clipboard access (an older browser, or not allowed): select the
      // snippet so it can be copied by hand.
      if (code.current) getSelection()?.selectAllChildren(code.current)
      setLabel("Press Ctrl+C")
    }
    setTimeout(() => setLabel("Copy"), 1600)
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <ModuleCard
          as="button"
          title={item.name}
          description={item.description}
          color={item.color}
          icon={item.icon}
          aside={<CodeIcon className="size-3" />}
        />
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">Discord CSS snippets</DialogTitle>
          <DialogDescription className="text-sm/relaxed">
            A set of snippets that restyle the Discord client. Some are for general use, others are tuned to how I like
            it. Each folder explains its snippet. Paste this into your client mod's Quick CSS or Custom CSS.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#323239] bg-[#151518] p-3 sm:flex-nowrap">
          <code ref={code} className="min-w-0 flex-1 text-xs break-all">
            {snippet}
          </code>
          <Button variant="secondary" size="sm" onClick={copy} className="shrink-0 bg-[#3a3a42] text-foreground hover:bg-white hover:text-black">
            {label === "Copied" ? <CheckIcon /> : <CopyIcon />}
            {label}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
