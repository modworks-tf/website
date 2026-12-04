import * as React from "react"
import type { Picture } from "@/lib/shots"
import { cn } from "@/lib/utils"

/** A picture from src/lib/shots.ts as an <img>. */
export function Img({
  picture,
  alt,
  sizes = "(min-width: 1024px) 50rem, 100vw",
  className,
  ...rest
}: { picture: Picture; alt: string; sizes?: string; ref?: React.Ref<HTMLImageElement> } & Omit<
  React.ImgHTMLAttributes<HTMLImageElement>,
  "src"
>) {
  return (
    <img
      src={picture.src}
      srcSet={picture.srcset}
      sizes={sizes}
      width={picture.width}
      height={picture.height}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      className={className}
      {...rest}
    />
  )
}

/** A small label over a picture's corner. */
export function Tag({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "pointer-events-none absolute top-3 rounded-md bg-black/65 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm",
        className
      )}
    >
      {children}
    </span>
  )
}

/**
 * Two pictures of the same view, the "before" over the "after" and cut off at
 * the slider, which starts in the middle. Drag anywhere on it, or move the
 * handle with the arrow keys. A vertical swipe still scrolls the page.
 */
export function Compare({
  before,
  after,
  labels = ["Before", "After"],
  alt,
}: {
  before: Picture
  after: Picture
  labels?: [string, string]
  alt: string
}) {
  const [position, setPosition] = React.useState(50)
  const box = React.useRef<HTMLDivElement>(null)
  const dragging = React.useRef(false)

  function moveTo(clientX: number) {
    const rect = box.current!.getBoundingClientRect()
    setPosition(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)))
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const step = event.shiftKey ? 10 : 2
    const next =
      event.key === "ArrowLeft" ? position - step
      : event.key === "ArrowRight" ? position + step
      : event.key === "Home" ? 0
      : event.key === "End" ? 100
      : null
    if (next === null) return
    event.preventDefault()
    setPosition(Math.min(100, Math.max(0, next)))
  }

  return (
    <div
      ref={box}
      className="relative cursor-ew-resize touch-pan-y overflow-hidden rounded-lg bg-black select-none"
      onPointerDown={(event) => {
        dragging.current = true
        event.currentTarget.setPointerCapture(event.pointerId)
        moveTo(event.clientX)
      }}
      onPointerMove={(event) => dragging.current && moveTo(event.clientX)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
    >
      <Img picture={after} alt={alt} className="block h-auto w-full" />
      <Img
        picture={before}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 size-full object-cover"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      />

      <Tag className={cn("left-3 transition-opacity", position < 12 && "opacity-0")}>{labels[0]}</Tag>
      <Tag className={cn("right-3 transition-opacity", position > 88 && "opacity-0")}>{labels[1]}</Tag>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgb(0_0_0/25%)]"
        style={{ left: `${position}%` }}
      />
      <div
        role="slider"
        tabIndex={0}
        aria-label={`${labels[0]} and ${labels[1]}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(position)}
        aria-valuetext={`${Math.round(position)}% ${labels[0].toLowerCase()}`}
        onKeyDown={onKeyDown}
        className="absolute top-1/2 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white bg-white/10 text-white shadow-[0_2px_12px_rgb(0_0_0/35%)] backdrop-blur-md outline-none focus-visible:ring-4 focus-visible:ring-white/40"
        style={{ left: `${position}%` }}
      >
        {/* Two small solid arrows, as on comfig.app's slider. */}
        <svg viewBox="0 0 24 24" className="size-5 drop-shadow-[0_1px_2px_rgb(0_0_0/50%)]" fill="currentColor" aria-hidden="true">
          <path d="M10 6.5v11L3.5 12z" />
          <path d="M14 6.5v11l6.5-5.5z" />
        </svg>
      </div>
    </div>
  )
}

/** Two pictures side by side, each with its label: for views that don't line up, like a flipped viewmodel. */
export function Pair({ left, right, labels, alt }: { left: Picture; right: Picture; labels: [string, string]; alt: string }) {
  return (
    <div className="grid gap-3 @2xl/main:grid-cols-2">
      {[left, right].map((picture, i) => (
        <div key={i} className="relative overflow-hidden rounded-lg bg-black">
          <Img picture={picture} alt={`${alt}: ${labels[i]}`} sizes="(min-width: 1024px) 25rem, 100vw" className="block h-auto w-full" />
          <Tag className="left-3">{labels[i]}</Tag>
        </div>
      ))}
    </div>
  )
}
