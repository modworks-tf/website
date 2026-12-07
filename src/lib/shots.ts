/**
 * The pictures in src/assets, sized for the page: each becomes a set of
 * copies at a few widths, and the browser picks the one its screen needs.
 * Screenshots become WebP; PNGs (text and pixel fonts) stay PNG, which keeps
 * their edges sharp.
 *
 * Add a picture by putting it under src/assets and naming it in a mod's
 * `shots` or `card` (src/data/tf2.ts), as "mods/<slug>/<file>". Take
 * screenshots at 1920 wide or more; they're scaled down here.
 */
import { getImage } from "astro:assets";
import type { ImageMetadata } from "astro";
import type { Shot, Tf2Mod } from "@/data/tf2";

export interface Picture {
  src: string;
  srcset?: string;
  width: number;
  height: number;
}

/**
 * A card's picture: one image, or two of the same view split down the middle.
 * "contain" shows all of it (a program's window) rather than filling the card.
 */
export type Thumb = { image: Picture; fit?: "contain" } | { compare: { before: Picture; after: Picture } };

/** A shot with its files turned into pictures. */
export type ResolvedShot = { title: string; caption?: string; alt: string } & (
  | { type: "image"; src: Picture; pixel?: boolean }
  | { type: "compare"; before: Picture; after: Picture; labels: [string, string] }
  | { type: "pair"; left: Picture; right: Picture; labels: [string, string] }
  | { type: "slideshow"; slides: { src: Picture; label: string }[] }
);

const files = import.meta.glob<{ default: ImageMetadata }>("/src/assets/**/*.{png,jpg,jpeg,webp,avif}", { eager: true });

/** A file from src/assets, as Astro imports it. */
export function fileAt(path: string): ImageMetadata {
  const file = files[`/src/assets/${path}`]?.default;
  if (!file) throw new Error(`No picture at src/assets/${path}`);
  return file;
}

/** One file from src/assets, at the widths given (never wider than it is). */
export async function picture(path: string, widths = [480, 640, 960, 1280, 1600, 1920]): Promise<Picture> {
  const file = fileAt(path);
  const fit = widths.filter((w) => w < file.width);
  const image = await getImage({
    src: file,
    format: path.endsWith(".png") ? "png" : "webp",
    quality: 90,
    widths: [...fit, file.width].filter((w, i, all) => all.indexOf(w) === i),
  });
  return { src: image.src, srcset: image.srcSet.attribute, width: file.width, height: file.height };
}

export async function resolveShot(shot: Shot): Promise<ResolvedShot> {
  const { title, caption, alt } = shot;
  if (shot.type === "image") return { title, caption, alt, type: "image", src: await picture(shot.src), pixel: shot.pixel };
  if (shot.type === "compare")
    return {
      title,
      caption,
      alt,
      type: "compare",
      before: await picture(shot.before),
      after: await picture(shot.after),
      labels: shot.labels ?? ["Before", "After"],
    };
  if (shot.type === "slideshow")
    return {
      title,
      caption,
      alt,
      type: "slideshow",
      slides: await Promise.all(shot.slides.map(async ({ src, label }) => ({ src: await picture(src), label }))),
    };
  return { title, caption, alt, type: "pair", left: await picture(shot.left), right: await picture(shot.right), labels: shot.labels };
}

/**
 * The file a mod's card shows, from src/assets: its `card`, or else its first
 * shot. A before-and-after belongs on the page; the card shows just the "after".
 */
export function thumbSource(mod: Tf2Mod): string | undefined {
  if (typeof mod.card === "string") return mod.card;
  if (mod.card) return mod.card.after;
  const first = mod.shots?.[0];
  if (!first) return undefined;
  return first.type === "image" ? first.src
    : first.type === "compare" ? first.after
    : first.type === "slideshow" ? first.slides[0].src
    : first.left;
}

/** A mod's card picture: its `card` (one picture or a before and after), or else its first shot's. */
export async function thumbOf(mod: Tf2Mod): Promise<Thumb | undefined> {
  const widths = [400, 640, 800, 1200];
  if (mod.card && typeof mod.card !== "string")
    return { compare: { before: await picture(mod.card.before, widths), after: await picture(mod.card.after, widths) } };
  const src = thumbSource(mod);
  return src ? { image: await picture(src, widths), fit: typeof mod.card === "string" ? mod.cardFit : undefined } : undefined;
}

/** Every mod's card picture, by slug. */
export async function thumbsOf(mods: Tf2Mod[]): Promise<Record<string, Thumb>> {
  const out: Record<string, Thumb> = {};
  for (const mod of mods) {
    const thumb = await thumbOf(mod);
    if (thumb) out[mod.slug] = thumb;
  }
  return out;
}
