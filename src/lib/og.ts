/**
 * What a link to the site shows when it's pasted into Discord (or anywhere
 * else that reads Open Graph): a large picture under the title, and the side
 * bar in the page's colour (CommonHead).
 *
 * A page with screenshots shows one of them (`ogPhoto`). Every other page
 * gets a card drawn at build time by src/pages/og/[...card].png.ts: its icon
 * in its colour, glowing on the site's dark dot grid, or the modworks logo
 * for pages that aren't about one thing.
 */
import { getImage } from "astro:assets";
import { iconDefinitions, type IconName } from "@/components/ui/icons";
import { fileAt } from "./shots";
import { mods, pageOf } from "@/data/tf2";
import { tools } from "@/data/tools";
import { tools as discordTools } from "@/data/discord";

export interface OgImage {
  /** A path on this site, or a full address. */
  src: string;
  width: number;
  height: number;
  alt?: string;
}

/** The site's own colour: it's black, white and grey, so its embeds are white. */
export const SITE_COLOR = "#fafafa";

/** The size Discord, Twitter and the rest all show large. */
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

/** A card to draw: an icon in a colour, or the logo. */
export interface Card {
  color: string;
  icon: IconName | "logo";
}

/**
 * Every page with a card of its own, by its path: the mods, the tools, the
 * Discord downloads hosted here, and the Discord page in Discord's blurple.
 * Any other page gets "modworks".
 */
export const cards: Record<string, Card> = {
  modworks: { color: SITE_COLOR, icon: "logo" },
  "app/discord": { color: "#5865f2", icon: "discord" },
  ...Object.fromEntries(mods.map((mod) => [pageOf(mod).slice(1), { color: mod.color, icon: mod.icon }])),
  ...Object.fromEntries(tools.map((tool) => [tool.href.slice(1), { color: tool.color, icon: tool.icon }])),
  ...Object.fromEntries(
    discordTools
      .filter((tool) => tool.href?.startsWith("/app/"))
      .map((tool) => [tool.href!.slice(1), { color: tool.color, icon: tool.icon }])
  ),
};

/** The card for a page, by its path; the logo's where it has none. */
export function cardFor(pathname: string): { key: string; card: Card; image: OgImage } {
  const path = pathname.replace(/^\/|\/$/g, "");
  const key = path in cards ? path : "modworks";
  return { key, card: cards[key], image: { src: `/og/${key}.png`, width: OG_WIDTH, height: OG_HEIGHT } };
}

/**
 * A screenshot from src/assets, sized for an embed: cropped to 1200 × 630,
 * or for a program's window ("contain"), all of it at up to 1200 wide.
 * JPEG, which every site that unfurls links can show; PNGs (text, pixel art)
 * stay PNG.
 */
export async function ogPhoto(path: string, options: { fit?: "contain"; alt?: string } = {}): Promise<OgImage> {
  const file = fileAt(path);
  const width = Math.min(OG_WIDTH, file.width);
  const height = options.fit === "contain" ? Math.round((file.height * width) / file.width) : Math.round((width * OG_HEIGHT) / OG_WIDTH);
  const image = await getImage({
    src: file,
    format: path.endsWith(".png") ? "png" : "jpg",
    quality: 85,
    width,
    height,
    fit: "cover",
  });
  return { src: image.src, width, height, alt: options.alt };
}

/** The modworks "M" (Logo.astro), 523 × 491. */
const LOGO = "M0 0L225 169L162 219L94 169L94 221L161 272L523 0L523 98L227 320L262 347L523 150L523 491L428 421L428 310L262 435L94 310L94 421L0 491Z";

/** A shape centred on (cx, cy), scaled to fit a square of `size`. */
function centred(paths: string[], w: number, h: number, cx: number, cy: number, size: number, fill: string, opacity = 1) {
  const scale = size / Math.max(w, h);
  const x = cx - (w * scale) / 2;
  const y = cy - (h * scale) / 2;
  return `<g transform="translate(${x} ${y}) scale(${scale})" fill="${fill}" fill-opacity="${opacity}">${paths
    .map((d) => `<path d="${d}"/>`)
    .join("")}</g>`;
}

/** A card as SVG, 1200 × 630, for sharp to turn into a PNG. */
export function cardSvg({ color, icon }: Card): string {
  const W = OG_WIDTH;
  const H = OG_HEIGHT;
  const cx = W / 2;
  const cy = H / 2;
  // White glows far brighter than a colour does, so the logo's is fainter.
  const glow = icon === "logo" ? 0.4 : 1;
  let middle: string;
  if (icon === "logo") {
    middle = centred([LOGO], 523, 491, cx, cy, 250, "#fafafa");
  } else {
    const [w, h, , , path] = iconDefinitions[icon].icon;
    const paths = Array.isArray(path) ? path : [path];
    const box = 280;
    // The badge the site draws by every mod (ModBadge): a rounded square
    // tinted with its colour, the icon in it at half the size.
    middle =
      `<rect x="${cx - box / 2}" y="${cy - box / 2}" width="${box}" height="${box}" rx="56" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-opacity="0.4" stroke-width="3"/>` +
      centred(paths, w, h, cx, cy, box / 2, color) +
      // The logo, small, in the corner: whose card it is.
      centred([LOGO], 523, 491, W - 72, H - 64, 44, "#fafafa", 0.35);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <pattern id="dots" width="28" height="28" patternUnits="userSpaceOnUse">
      <circle cx="14" cy="14" r="1.6" fill="#ffffff" fill-opacity="0.11"/>
    </pattern>
    <radialGradient id="fade" cx="50%" cy="50%" r="65%">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <mask id="grid"><rect width="${W}" height="${H}" fill="url(#fade)"/></mask>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="${color}" stop-opacity="${0.45 * glow}"/>
      <stop offset="0.5" stop-color="${color}" stop-opacity="${0.12 * glow}"/>
      <stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="edge" x1="0" x2="1">
      <stop offset="0" stop-color="${color}" stop-opacity="0"/>
      <stop offset="0.5" stop-color="${color}"/>
      <stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="#0a0a0a"/>
  <rect width="${W}" height="${H}" fill="url(#dots)" mask="url(#grid)"/>
  <ellipse cx="${cx}" cy="${cy}" rx="560" ry="360" fill="url(#glow)"/>
  <rect y="${H - 3}" width="${W}" height="3" fill="url(#edge)" fill-opacity="${0.8 * glow}"/>
  ${middle}
</svg>`;
}
