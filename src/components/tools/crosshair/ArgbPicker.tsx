import * as React from "react"
import { cn } from "@/lib/utils"

/**
 * A colour picker with alpha built in: a saturation and brightness square, a
 * hue strip, an alpha strip, and the colour as ARGB hex (#AARRGGBB).
 */

/** Hue 0 to 360, saturation and value 0 to 1, alpha 0 to 255. */
export interface Hsva {
  h: number
  s: number
  v: number
  a: number
}

export type Rgba = readonly [number, number, number, number]

export function hsvaToRgba({ h, s, v, a }: Hsva): Rgba {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255)
  }
  return [f(5), f(3), f(1), Math.round(a)]
}

export function rgbaToHsva([r, g, b, a]: Rgba, keepHue = 0): Hsva {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255]
  const max = Math.max(rr, gg, bb)
  const d = max - Math.min(rr, gg, bb)
  let h = keepHue
  if (d > 0) {
    if (max === rr) h = 60 * (((gg - bb) / d + 6) % 6)
    else if (max === gg) h = 60 * ((bb - rr) / d + 2)
    else h = 60 * ((rr - gg) / d + 4)
  }
  return { h, s: max === 0 ? 0 : d / max, v: max, a }
}

const hex2 = (n: number) => n.toString(16).padStart(2, "0")
/** "#rrggbb", for comparing with the swatches. */
export const rgbHex = ([r, g, b]: Rgba) => `#${hex2(r)}${hex2(g)}${hex2(b)}`
/** "#AARRGGBB". */
export const argbHex = ([r, g, b, a]: Rgba) => `#${hex2(a)}${hex2(r)}${hex2(g)}${hex2(b)}`.toUpperCase()
export const cssColor = ([r, g, b, a]: Rgba) => `rgba(${r}, ${g}, ${b}, ${a / 255})`

export function parseRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const CHECKER = "repeating-conic-gradient(#2c2c33 0 25%, #1c1c20 0 50%) 0 0 / 10px 10px"
const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Drags across an element, calling back with where the pointer is (0 to 1 each way). */
function useDrag(onMove: (x: number, y: number) => void) {
  const move = (event: React.PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    onMove(clamp01((event.clientX - rect.left) / rect.width), clamp01((event.clientY - rect.top) / rect.height))
  }
  return {
    onPointerDown(event: React.PointerEvent<HTMLElement>) {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.focus()
      move(event)
    },
    onPointerMove(event: React.PointerEvent<HTMLElement>) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event)
    },
  }
}

/** A horizontal strip: the hue or the alpha. */
function Strip({
  label,
  value,
  max,
  background,
  thumb,
  onChange,
  format,
}: {
  label: string
  value: number
  max: number
  background: string
  thumb: string
  onChange: (value: number) => void
  format: (value: number) => string
}) {
  const drag = useDrag((x) => onChange(x * max))
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      aria-valuetext={format(value)}
      className="relative rounded-md h-3 cursor-pointer touch-none ring-1 ring-[#323239] outline-none focus-visible:ring-[#8a8a94]"
      style={{ background }}
      {...drag}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 10 : 1
        if (event.key === "ArrowLeft" || event.key === "ArrowDown") onChange(Math.max(0, value - step))
        else if (event.key === "ArrowRight" || event.key === "ArrowUp") onChange(Math.min(max, value + step))
        else return
        event.preventDefault()
      }}
    >
      <span
        className="pointer-events-none absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 ring-2 ring-white shadow-[0_0_0_3px_rgba(0,0,0,0.45)]"
        style={{ left: `${(value / max) * 100}%`, background: thumb }}
      />
    </div>
  )
}

export function ArgbPicker({ value, onChange, field }: { value: Hsva; onChange: (next: Hsva) => void; field: string }) {
  const rgba = hsvaToRgba(value)
  const [r, g, b] = rgba
  const pure = hsvaToRgba({ h: value.h, s: 1, v: 1, a: 255 })
  const [text, setText] = React.useState(argbHex(rgba))
  const [editing, setEditing] = React.useState(false)
  React.useEffect(() => {
    if (!editing) setText(argbHex(rgba))
  })

  const square = useDrag((x, y) => onChange({ ...value, s: x, v: 1 - y }))

  /** Takes #AARRGGBB, or #RRGGBB keeping the alpha as it is. */
  function typed(raw: string) {
    setText(raw)
    const v = raw.trim().replace(/^#/, "")
    if (/^[0-9a-f]{8}$/i.test(v)) {
      const n = parseInt(v, 16)
      onChange(rgbaToHsva([(n >> 16) & 255, (n >> 8) & 255, n & 255, (n >>> 24) & 255], value.h))
    } else if (/^[0-9a-f]{6}$/i.test(v)) {
      onChange(rgbaToHsva([...parseRgb(v), value.a], value.h))
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuetext={`Saturation ${Math.round(value.s * 100)}%, brightness ${Math.round(value.v * 100)}%`}
        className="relative rounded-md h-32 cursor-crosshair touch-none ring-1 ring-[#323239] outline-none focus-visible:ring-[#8a8a94]"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${rgbHex(pure)})` }}
        {...square}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 0.1 : 0.01
          const next = { ...value }
          if (event.key === "ArrowLeft") next.s = clamp01(value.s - step)
          else if (event.key === "ArrowRight") next.s = clamp01(value.s + step)
          else if (event.key === "ArrowUp") next.v = clamp01(value.v + step)
          else if (event.key === "ArrowDown") next.v = clamp01(value.v - step)
          else return
          event.preventDefault()
          onChange(next)
        }}
      >
        <span
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white shadow-[0_0_0_3px_rgba(0,0,0,0.45)]"
          style={{ left: `${value.s * 100}%`, top: `${(1 - value.v) * 100}%`, background: rgbHex(rgba) }}
        />
      </div>
      <Strip
        label="Hue"
        value={value.h}
        max={360}
        background="linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)"
        thumb={rgbHex(pure)}
        onChange={(h) => onChange({ ...value, h: Math.min(359.9, h) })}
        format={(h) => `${Math.round(h)}°`}
      />
      <Strip
        label="Alpha"
        value={value.a}
        max={255}
        background={`linear-gradient(to right, rgba(${r},${g},${b},0), rgb(${r},${g},${b})), ${CHECKER}`}
        thumb={`linear-gradient(${cssColor(rgba)}, ${cssColor(rgba)}), ${CHECKER}`}
        onChange={(a) => onChange({ ...value, a: Math.round(a) })}
        format={(a) => `${Math.round(a)} of 255`}
      />
      <div className="flex items-center gap-2">
        <span
          className="size-9 shrink-0 rounded-md ring-1 ring-[#323239]"
          style={{ background: `linear-gradient(${cssColor(rgba)}, ${cssColor(rgba)}), ${CHECKER}` }}
          aria-hidden="true"
        />
        <input
          value={text}
          onChange={(event) => typed(event.target.value)}
          onFocus={() => setEditing(true)}
          onBlur={() => {
            setEditing(false)
            setText(argbHex(rgba))
          }}
          className={cn(field, "flex-1 font-mono")}
          aria-label="Colour as ARGB hex, #AARRGGBB"
          title="#AARRGGBB: alpha, red, green, blue. Six digits keep the alpha."
          spellCheck={false}
        />
        <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground" title="Alpha">
          {Math.round((value.a / 255) * 100)}%
        </span>
      </div>
    </div>
  )
}
