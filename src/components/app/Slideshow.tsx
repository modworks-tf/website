import * as React from "react"
import { Img, Tag } from "@/components/app/Compare"
import { CaretLeftIcon, CaretRightIcon } from "@/components/ui/icons"
import type { Picture } from "@/lib/shots"
import { cn } from "@/lib/utils"

/** How long each picture stays before the next, in ms. */
const INTERVAL = 3500

/** How a picture slides in: quick to start, slow to settle. */
const SLIDE = { duration: 650, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }

/**
 * Pictures shown one at a time, each sliding in over the last on its own and
 * starting over after the last. The one leaving drifts the other way and
 * dims, a little behind, so the new one seems to pass over it. Arrows at the
 * sides, the arrow keys or a swipe step through them by hand, and the dots
 * underneath show how many there are and jump to one; each slides in from
 * the side it's on. It holds still while the pointer or focus is on it, and
 * while it's off screen. With reduced motion, the pictures fade instead.
 */
export function Slideshow({
  slides,
  alt,
  sizes,
}: {
  slides: { src: Picture; label: string }[]
  alt: string
  /** How wide it's shown, for picking a picture's size; see Img. */
  sizes?: string
}) {
  const [current, setCurrent] = React.useState(0)
  const [held, setHeld] = React.useState(false)
  const [visible, setVisible] = React.useState(false)
  // Bumped on every step by hand, so the timer starts its wait again.
  const [manual, setManual] = React.useState(0)
  const box = React.useRef<HTMLDivElement>(null)
  const pictures = React.useRef<(HTMLImageElement | null)[]>([])
  const swipe = React.useRef<number | null>(null)
  // The one showing before this one, and which way the step went: 1 forward, -1 back.
  const last = React.useRef(0)
  const direction = React.useRef(1)
  const count = slides.length

  const step = React.useCallback(
    (index: number, way: number) => {
      direction.current = way
      setCurrent(((index % count) + count) % count)
    },
    [count]
  )

  const go = React.useCallback(
    (index: number, way: number) => {
      step(index, way)
      setManual((n) => n + 1)
    },
    [step]
  )

  React.useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.4 })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    if (held || !visible || count < 2) return
    const timer = window.setTimeout(() => step(current + 1, 1), INTERVAL)
    return () => window.clearTimeout(timer)
  }, [current, held, visible, manual, count, step])

  // Plays the step between the last picture and this one. The classes below
  // already show only this one; the animations run over the top of them.
  React.useLayoutEffect(() => {
    const from = last.current
    last.current = current
    if (from === current) return
    const leaving = pictures.current[from]
    const coming = pictures.current[current]
    if (!leaving || !coming) return
    for (const picture of pictures.current) picture?.getAnimations().forEach((animation) => animation.cancel())

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // A crossfade: nothing moves.
      coming.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: "ease" })
      leaving.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 500 })
      return
    }
    const way = direction.current
    coming.animate([{ transform: `translateX(${way * 100}%)` }, { transform: "translateX(0)" }], SLIDE)
    leaving.animate(
      [
        { opacity: 1, transform: "translateX(0)", filter: "brightness(1)" },
        { opacity: 1, transform: `translateX(${way * -30}%)`, filter: "brightness(0.4)" },
      ],
      SLIDE
    )
  }, [current])

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowLeft") go(current - 1, -1)
    else if (event.key === "ArrowRight") go(current + 1, 1)
    else return
    event.preventDefault()
  }

  const arrow =
    "absolute top-1/2 z-10 grid size-10 -translate-y-1/2 place-items-center rounded-full border border-white/25 bg-black/45 text-white backdrop-blur-sm transition-colors outline-none hover:bg-black/70 focus-visible:ring-4 focus-visible:ring-white/40"

  return (
    <div
      ref={box}
      role="region"
      aria-roledescription="carousel"
      aria-label={alt}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerEnter={(event) => event.pointerType === "mouse" && setHeld(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setHeld(false)}
      onPointerDown={(event) => event.pointerType !== "mouse" && (swipe.current = event.clientX)}
      onPointerUp={(event) => {
        if (swipe.current === null) return
        const distance = event.clientX - swipe.current
        swipe.current = null
        if (Math.abs(distance) > 40) go(current + (distance < 0 ? 1 : -1), distance < 0 ? 1 : -1)
      }}
      onPointerCancel={() => (swipe.current = null)}
      className="group relative isolate touch-pan-y overflow-hidden rounded-lg bg-black outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {/* The first holds the box's shape; the rest sit over it. The one showing is on top, so it slides in over the one leaving. */}
      {slides.map((slide, i) => (
        <Img
          key={i}
          ref={(picture) => {
            pictures.current[i] = picture
          }}
          picture={slide.src}
          sizes={sizes}
          alt={`${alt}: ${slide.label}`}
          aria-hidden={i !== current}
          className={cn(
            "block h-auto w-full will-change-transform",
            i === 0 ? "relative" : "absolute inset-0 size-full object-cover",
            i === current ? "z-1 opacity-100" : "z-0 opacity-0"
          )}
        />
      ))}

      <Tag className="left-3 z-10 animate-in duration-500 fade-in motion-safe:slide-in-from-left-2" key={current}>
        {slides[current].label}
      </Tag>
      <span className="sr-only" aria-live="polite">
        {`${current + 1} of ${count}: ${slides[current].label}`}
      </span>

      {count > 1 && (
        <>
          <button type="button" aria-label="Previous picture" onClick={() => go(current - 1, -1)} className={cn(arrow, "left-3")}>
            <CaretLeftIcon className="size-4" />
          </button>
          <button type="button" aria-label="Next picture" onClick={() => go(current + 1, 1)} className={cn(arrow, "right-3")}>
            <CaretRightIcon className="size-4" />
          </button>

          <div className="absolute inset-x-0 bottom-3 z-10 flex justify-center">
            <div className="flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1.5 backdrop-blur-sm">
              {slides.map((slide, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Picture ${i + 1} of ${count}: ${slide.label}`}
                  aria-current={i === current}
                  onClick={() => i !== current && go(i, i > current ? 1 : -1)}
                  className={cn(
                    "h-2 rounded-full transition-all duration-300 outline-none focus-visible:ring-2 focus-visible:ring-white/70",
                    i === current ? "w-5 bg-white" : "w-2 bg-white/45 hover:bg-white/75"
                  )}
                />
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
